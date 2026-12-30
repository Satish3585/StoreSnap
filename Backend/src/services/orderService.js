import crypto from 'node:crypto';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Customer from '../models/Customer.js';
import Udhaar from '../models/Udhaar.js';
import ApiError from '../utils/ApiError.js';
import { env } from '../config/environment.js';
import { withTransaction } from '../utils/transaction.js';
import { normalizeIndianMobile } from '../validators/authValidator.js';

export const ALLOWED_ORDER_STATUSES = new Set([
  'NEW',
  'CONFIRMED',
  'PACKED',
  'COMPLETED',
  'CANCELLED',
]);

export async function getOrdersByStore(storeId, { page, limit, paymentMode, status, orderStatus } = {}) {
  const query = { storeId };
  if (paymentMode && paymentMode !== 'ALL') query.paymentMode = paymentMode;
  if (status && status !== 'ALL') query.reconciliationStatus = status;
  if (orderStatus && orderStatus !== 'ALL') query.orderStatus = orderStatus;

  const cursor = Order.find(query).sort({ orderedAt: -1 });
  if (limit) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit)));
    const safePage = Math.max(1, Number(page || 1));
    cursor.skip((safePage - 1) * safeLimit).limit(safeLimit);
    const [items, total] = await Promise.all([cursor.lean(), Order.countDocuments(query)]);
    return { items, total, page: safePage, limit: safeLimit };
  }
  return cursor.lean();
}

/**
 * Pure atomic order execution helper (reusable inside tests with an injected adapter).
 * Decrements stock strictly when stockQty >= qty, rolling back via thrown ApiError(409)
 * inside a MongoDB replica-set transaction when insufficient stock is encountered.
 */
export async function executeOrderCreation(payload, session = null) {
  const storeId = payload.storeId;
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');

  const opts = session ? { session } : {};
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim().slice(0, 128) : undefined;
  if (idempotencyKey) {
    const byKey = await Order.findOne({ storeId, idempotencyKey }, null, opts).lean();
    if (byKey) return byKey;
  }

  const orderId = (payload.orderId && String(payload.orderId).trim()) || `ord_${crypto.randomBytes(4).toString('hex')}`;
  const existing = await Order.findOne({ orderId }, null, opts).lean();
  if (existing && existing.storeId !== storeId) {
    throw new ApiError(409, 'orderId already belongs to another store', 'CROSS_STORE_CONFLICT');
  }
  if (existing) {
    return existing;
  }

  let orderedAt = new Date();
  if (payload.orderedAt !== undefined && payload.orderedAt !== '') {
    const parsed = new Date(payload.orderedAt);
    if (!Number.isFinite(parsed.getTime())) {
      throw new ApiError(400, 'orderedAt must be a valid date', 'VALIDATION_ERROR');
    }
    orderedAt = parsed;
  }

  const paymentMode = payload.paymentMode || 'UPI_ASSISTED';
  const upiRef = payload.upiRef ? String(payload.upiRef).trim() : '';
  const items = Array.isArray(payload.items) ? payload.items : [];
  const requestedStatus = payload.orderStatus ? String(payload.orderStatus).toUpperCase() : 'NEW';
  const orderStatus = ALLOWED_ORDER_STATUSES.has(requestedStatus) ? requestedStatus : 'NEW';

  const reconciliationStatus =
    paymentMode === 'CASH'
      ? 'CONFIRMED'
      : paymentMode === 'UPI_ASSISTED'
        ? 'PENDING_MANUAL'
        : 'NOT_APPLICABLE';

  // Decrement stock first with strict stockQty >= item.qty guard (rolls back inside tx on failure)
  for (const item of items) {
    if (item.productId && Number(item.qty) > 0) {
      const dec = await Product.updateOne(
        { storeId, productId: item.productId, isDeleted: { $ne: true }, stockQty: { $gte: Number(item.qty) } },
        { $inc: { stockQty: -Number(item.qty) } },
        opts
      );
      if (dec.matchedCount === 0) {
        const prod = await Product.findOne({ storeId, productId: item.productId }, null, opts).lean();
        if (prod) {
          throw new ApiError(
            409,
            `Insufficient stock for ${prod.name} (available: ${prod.stockQty}, requested: ${item.qty})`,
            'INSUFFICIENT_STOCK'
          );
        }
      }
    }
  }

  const [order] = await Order.create(
    [
      {
        orderId,
        storeId,
        customerId: String(payload.customerId).trim(),
        customerName: payload.customerName ? String(payload.customerName).trim() : '',
        customerPhone: payload.customerPhone ? String(payload.customerPhone).trim() : '',
        channel: payload.channel === 'STOREFRONT' ? 'STOREFRONT' : 'POS',
        ...(idempotencyKey ? { idempotencyKey } : {}),
        items,
        totalAmount: Number(payload.totalAmount),
        orderStatus,
        paymentMode,
        reconciliationStatus,
        upiRef,
        notes: payload.notes ? String(payload.notes).trim() : '',
        orderedAt,
      },
    ],
    opts
  );

  if (paymentMode === 'UDHAAR') {
    await Udhaar.findOneAndUpdate(
      { udhaarId: `udh_${orderId}` },
      {
        $setOnInsert: {
          udhaarId: `udh_${orderId}`,
          storeId,
          customerId: order.customerId,
          amount: order.totalAmount,
          paidAmount: 0,
          balanceAmount: order.totalAmount,
          payments: [],
          daysOverdue: 0,
          dueDate: new Date(Date.now() + 7 * 86400000),
          note: `Credit for order ${orderId}`,
          status: 'PENDING',
        },
      },
      { upsert: true, new: true, ...opts }
    );
  }

  return order.toObject();
}

export async function createOrder(payload) {
  return withTransaction(
    (session) => executeOrderCreation(payload, session),
    { requireTransaction: env.requireTransactions }
  );
}

/**
 * Public storefront checkout: derives line-item prices strictly from DB Product records,
 * enforces isPublished & non-negative stock, prevents duplicates via idempotencyKey,
 * and marks UPI orders PENDING_MANUAL (never auto-confirmed without reconciliation).
 */
export async function createPublicStorefrontOrder(storeId, payload = {}) {
  const customerName = String(payload.customerName || '').trim();
  const normalizedPhone = normalizeIndianMobile(payload.customerPhone || '');
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const paymentMode = payload.paymentMode === 'CASH' ? 'CASH' : 'UPI_ASSISTED';
  const idempotencyKey = payload.idempotencyKey
    ? String(payload.idempotencyKey).trim().slice(0, 128)
    : undefined;

  if (!customerName || customerName.length < 2) {
    throw new ApiError(400, 'Customer name is required', 'VALIDATION_ERROR');
  }
  if (!normalizedPhone) {
    throw new ApiError(400, 'A valid 10-digit Indian mobile number is required', 'VALIDATION_ERROR');
  }
  if (!rawItems.length || rawItems.length > 50) {
    throw new ApiError(400, 'Order must contain between 1 and 50 items', 'VALIDATION_ERROR');
  }

  return withTransaction(
    async (session) => {
      const opts = session ? { session } : {};
      if (idempotencyKey) {
        const existing = await Order.findOne({ storeId, idempotencyKey }, null, opts).lean();
        if (existing) {
          return {
            orderId: existing.orderId,
            storeId: existing.storeId,
            orderStatus: existing.orderStatus,
            paymentMode: existing.paymentMode,
            reconciliationStatus: existing.reconciliationStatus,
            totalAmount: existing.totalAmount,
            items: existing.items,
            duplicate: true,
          };
        }
      }

      const verifiedItems = [];
      let totalAmount = 0;

      for (const reqItem of rawItems) {
        const productId = String(reqItem?.productId || '').trim();
        const qty = Math.floor(Number(reqItem?.qty));
        if (!productId || !Number.isFinite(qty) || qty < 1 || qty > 100) {
          throw new ApiError(400, 'Each cart item requires a valid productId and qty (1-100)', 'VALIDATION_ERROR');
        }
        const product = await Product.findOne(
          { storeId, productId, isDeleted: { $ne: true }, isPublished: { $ne: false } },
          null,
          opts
        ).lean();
        if (!product) {
          throw new ApiError(404, `Product "${productId}" is unavailable`, 'NOT_FOUND');
        }

        const dec = await Product.updateOne(
          { storeId, productId, isDeleted: { $ne: true }, stockQty: { $gte: qty } },
          { $inc: { stockQty: -qty } },
          opts
        );
        if (dec.matchedCount === 0) {
          throw new ApiError(
            409,
            `Insufficient stock for ${product.name} (available: ${product.stockQty})`,
            'INSUFFICIENT_STOCK'
          );
        }

        const linePrice = Number(product.price);
        totalAmount += linePrice * qty;
        verifiedItems.push({
          productId: product.productId,
          name: product.name,
          qty,
          price: linePrice,
        });
      }

      const phoneDigits = normalizedPhone.replace(/\D/g, '');
      const customerId = `cust_web_${phoneDigits.slice(-10)}`;
      await Customer.findOneAndUpdate(
        { storeId, customerId },
        {
          $setOnInsert: {
            customerId,
            storeId,
            name: customerName,
            phone: normalizedPhone,
            usualItem: verifiedItems[0]?.name || '',
            notes: 'Public storefront customer',
          },
        },
        { upsert: true, new: true, ...opts }
      );

      const orderId = `ord_${crypto.randomBytes(4).toString('hex')}`;
      const [created] = await Order.create(
        [
          {
            orderId,
            storeId,
            customerId,
            customerName,
            customerPhone: normalizedPhone,
            channel: 'STOREFRONT',
            ...(idempotencyKey ? { idempotencyKey } : {}),
            items: verifiedItems,
            totalAmount: Number(totalAmount.toFixed(2)),
            orderStatus: 'NEW',
            paymentMode,
            reconciliationStatus: 'PENDING_MANUAL',
            upiRef: '',
            notes: String(payload.notes || '').trim().slice(0, 300),
            orderedAt: new Date(),
          },
        ],
        opts
      );

      return {
        orderId: created.orderId,
        storeId: created.storeId,
        orderStatus: created.orderStatus,
        paymentMode: created.paymentMode,
        reconciliationStatus: created.reconciliationStatus,
        totalAmount: created.totalAmount,
        items: created.items,
        duplicate: false,
      };
    },
    { requireTransaction: env.requireTransactions }
  );
}

export async function updateOrderStatus(storeId, orderId, orderStatus) {
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
  const nextStatus = String(orderStatus || '').trim().toUpperCase();
  if (!ALLOWED_ORDER_STATUSES.has(nextStatus)) {
    throw new ApiError(
      400,
      'orderStatus must be NEW, CONFIRMED, PACKED, COMPLETED, or CANCELLED',
      'VALIDATION_ERROR'
    );
  }
  const updated = await Order.findOneAndUpdate(
    { storeId, orderId },
    { $set: { orderStatus: nextStatus } },
    { new: true }
  ).lean();
  if (!updated) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  return updated;
}

export async function reconcileOrderUpi(storeId, orderId, upiRef = '') {
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
  const cleanedRef = String(upiRef || '').trim();
  if (!cleanedRef) {
    throw new ApiError(
      400,
      'UPI reference / UTR number is required for assisted UPI reconciliation',
      'VALIDATION_ERROR'
    );
  }
  const existing = await Order.findOne({ storeId, orderId }).lean();
  if (!existing) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  if (existing.reconciliationStatus === 'CONFIRMED') {
    throw new ApiError(409, 'This order payment is already reconciled', 'ALREADY_RECONCILED');
  }
  const duplicateRef = await Order.findOne({
    storeId,
    orderId: { $ne: orderId },
    upiRef: cleanedRef,
  }).lean();
  if (duplicateRef) {
    throw new ApiError(
      409,
      'This UPI reference / UTR is already linked to another order',
      'DUPLICATE_UPI_REF'
    );
  }
  const order = await Order.findOneAndUpdate(
    { storeId, orderId, reconciliationStatus: { $ne: 'CONFIRMED' } },
    {
      $set: {
        paymentMode: 'UPI_ASSISTED',
        upiRef: cleanedRef,
        reconciliationStatus: 'CONFIRMED',
      },
    },
    { new: true }
  ).lean();
  if (!order) throw new ApiError(409, 'This order payment is already reconciled', 'ALREADY_RECONCILED');
  return order;
}

/**
 * Authorized public order tracking: requires both exact orderId and matching mobile number.
 */
export async function getPublicOrderStatus(storeId, orderId, phone) {
  const normalizedPhone = normalizeIndianMobile(phone || '');
  if (!normalizedPhone) {
    throw new ApiError(400, 'Enter a valid 10-digit mobile number to track your order', 'VALIDATION_ERROR');
  }
  const cleanedOrderId = String(orderId || '').trim();
  if (!cleanedOrderId) {
    throw new ApiError(400, 'Order reference ID is required', 'VALIDATION_ERROR');
  }
  const order = await Order.findOne({
    storeId,
    orderId: cleanedOrderId,
    customerPhone: normalizedPhone,
  }).lean();
  if (!order) {
    throw new ApiError(404, 'No matching order found for this reference and mobile number', 'NOT_FOUND');
  }
  return {
    orderId: order.orderId,
    storeId: order.storeId,
    orderStatus: order.orderStatus,
    paymentMode: order.paymentMode,
    reconciliationStatus: order.reconciliationStatus,
    totalAmount: order.totalAmount,
    items: (order.items || []).map((it) => ({
      name: it.name,
      qty: it.qty,
      price: it.price,
    })),
    orderedAt: order.orderedAt,
    updatedAt: order.updatedAt,
  };
}
