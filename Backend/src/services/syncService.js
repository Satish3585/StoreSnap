import crypto from 'node:crypto';
import SyncOperation from '../models/SyncOperation.js';
import Product from '../models/Product.js';
import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import Udhaar from '../models/Udhaar.js';
import Store from '../models/Store.js';
import ApiError from '../utils/ApiError.js';
import { env } from '../config/environment.js';
import { withTransaction } from '../utils/transaction.js';
import { buildWhatsAppUrl } from './repeatPurchaseService.js';
import { computeUdhaarLedger } from './udhaarService.js';
import { ALLOWED_ORDER_STATUSES } from './orderService.js';

const MAX_OP_ID_LENGTH = 128;

function createTransactionalAdapter() {
  return {
    async runInTransaction(fn) {
      return withTransaction(fn, { requireTransaction: env.requireTransactions });
    },
    async findOp(clientOpId, session) {
      return SyncOperation.findOne({ client_op_id: clientOpId }, null, session ? { session } : {}).lean();
    },
    async saveOp(doc, session) {
      if (session) {
        const [created] = await SyncOperation.create([doc], { session });
        return created;
      }
      return SyncOperation.create(doc);
    },
    async markOpConflict(clientOpId, errorMessage) {
      await SyncOperation.updateOne(
        { client_op_id: clientOpId },
        { $set: { status: 'CONFLICT', errorMessage: String(errorMessage || '') } }
      );
    },
    async applyDomainMutation(storeId, op, session) {
      const opts = session ? { session } : {};
      const entity = String(op.entity || '').toLowerCase();
      const action = String(op.action || 'UPSERT').toUpperCase();
      const payload = op.payload || {};

      if (entity === 'product') {
        const productId = payload.productId ? String(payload.productId).trim() : `prod_${crypto.randomBytes(4).toString('hex')}`;
        const existingOther = await Product.findOne({ productId }, null, opts).lean();
        if (existingOther && existingOther.storeId !== storeId) {
          throw new Error(`Product ${productId} belongs to another store`);
        }

        if (action === 'DELETE') {
          await Product.findOneAndUpdate({ storeId, productId }, { $set: { isDeleted: true } }, opts);
          return;
        }
        if (action === 'ADJUST_STOCK') {
          if (!payload.productId) throw new Error('productId is required for ADJUST_STOCK');
          const delta = Number(payload.delta);
          if (!Number.isFinite(delta)) throw new Error('Invalid stock delta');
          const product = await Product.findOne({ storeId, productId }, null, opts);
          if (!product) throw new Error(`Product ${productId} not found`);
          product.stockQty = Math.max(0, Number(product.stockQty || 0) + delta);
          await product.save(opts);
          return;
        }
        await Product.findOneAndUpdate(
          { storeId, productId },
          {
            $set: {
              productId,
              storeId,
              name: String(payload.name || 'Unnamed Product').trim(),
              brand: payload.brand ? String(payload.brand).trim() : '',
              netQuantity: payload.netQuantity ? String(payload.netQuantity).trim() : '',
              mfgDate: payload.mfgDate ? String(payload.mfgDate).trim() : '',
              barcode: payload.barcode ? String(payload.barcode).trim() : '',
              category: payload.category || 'Groceries',
              unit: payload.unit || 'unit',
              price: Math.max(0, Number(payload.price || 0)),
              stockQty: Math.max(0, Number(payload.stockQty ?? 0)),
              lowStockThreshold: Math.max(0, Number(payload.lowStockThreshold ?? 5)),
              expiryDate: payload.expiryDate || '',
              ocrConfidence: Math.max(0, Math.min(1, Number(payload.ocrConfidence || 0))),
              expiryConfirmed: Boolean(payload.expiryConfirmed),
              rawScanText: payload.rawScanText || '',
              ...(payload.imageUrl !== undefined ? { imageUrl: String(payload.imageUrl).trim() } : {}),
              ...(payload.photoStorageKey !== undefined ? { photoStorageKey: String(payload.photoStorageKey).trim() } : {}),
              ...(payload.isPublished !== undefined ? { isPublished: Boolean(payload.isPublished) } : {}),
              isDeleted: false,
            },
          },
          { upsert: true, new: true, ...opts }
        );
        return;
      }

      if (entity === 'order') {
        const orderId = payload.orderId ? String(payload.orderId).trim() : `ord_${crypto.randomBytes(4).toString('hex')}`;
        if (action === 'UPDATE_STATUS') {
          const nextStatus = String(payload.orderStatus || '').trim().toUpperCase();
          if (!ALLOWED_ORDER_STATUSES.has(nextStatus)) throw new Error('Invalid orderStatus');
          const updated = await Order.findOneAndUpdate(
            { storeId, orderId },
            { $set: { orderStatus: nextStatus } },
            { new: true, ...opts }
          );
          if (!updated) throw new Error(`Order ${orderId} not found`);
          return;
        }
        if (action === 'RECONCILE') {
          const ref = String(payload.upiRef || '').trim();
          if (!ref) throw new Error('upiRef is required for Assisted UPI reconciliation');
          const existingOrd = await Order.findOne({ storeId, orderId }, null, opts).lean();
          if (!existingOrd) throw new Error(`Order ${orderId} not found`);
          if (existingOrd.reconciliationStatus === 'CONFIRMED') return;
          const dupRef = await Order.findOne({ storeId, orderId: { $ne: orderId }, upiRef: ref }, null, opts).lean();
          if (dupRef) throw new Error(`UPI reference ${ref} is already linked to another order`);
          await Order.findOneAndUpdate(
            { storeId, orderId },
            {
              $set: {
                paymentMode: 'UPI_ASSISTED',
                upiRef: ref,
                reconciliationStatus: 'CONFIRMED',
              },
            },
            { new: true, ...opts }
          );
          return;
        }
        const existingOrder = await Order.findOne({ orderId }, null, opts).lean();
        if (existingOrder) {
          if (existingOrder.storeId !== storeId) {
            throw new Error(`Order ${orderId} belongs to another store`);
          }
          return;
        }

        const paymentMode = ['UPI_ASSISTED', 'UDHAAR', 'CASH'].includes(payload.paymentMode)
          ? payload.paymentMode
          : 'UPI_ASSISTED';
        const upiRef = payload.upiRef ? String(payload.upiRef).trim() : '';
        const items = Array.isArray(payload.items) ? payload.items : [];
        const totalAmount = Math.max(0, Number(payload.totalAmount || 0));
        const requestedStatus = String(payload.orderStatus || 'NEW').toUpperCase();
        const orderStatus = ALLOWED_ORDER_STATUSES.has(requestedStatus) ? requestedStatus : 'NEW';

        for (const item of items) {
          if (item && item.productId && Number(item.qty) > 0) {
            const dec = await Product.updateOne(
              { storeId, productId: item.productId, stockQty: { $gte: Number(item.qty) } },
              { $inc: { stockQty: -Number(item.qty) } },
              opts
            );
            if (dec.matchedCount === 0) {
              const prod = await Product.findOne({ storeId, productId: item.productId }, null, opts).lean();
              if (prod) {
                throw new Error(`Insufficient stock for ${prod.name} (available: ${prod.stockQty}, requested: ${item.qty})`);
              }
            }
          }
        }

        await Order.create(
          [
            {
              orderId,
              storeId,
              customerId: String(payload.customerId || 'walkin').trim(),
              ...(payload.idempotencyKey ? { idempotencyKey: String(payload.idempotencyKey).trim() } : {}),
              items,
              totalAmount,
              orderStatus,
              paymentMode,
              reconciliationStatus:
                paymentMode === 'CASH'
                  ? 'CONFIRMED'
                  : paymentMode === 'UPI_ASSISTED'
                    ? 'PENDING_MANUAL'
                    : 'NOT_APPLICABLE',
              upiRef,
              notes: payload.notes || '',
              orderedAt: payload.orderedAt ? new Date(payload.orderedAt) : new Date(),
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
                customerId: String(payload.customerId || 'walkin').trim(),
                amount: totalAmount,
                paidAmount: 0,
                balanceAmount: totalAmount,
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
        return;
      }

      if (entity === 'udhaar') {
        const udhaarId = payload.udhaarId ? String(payload.udhaarId).trim() : `udh_${crypto.randomBytes(4).toString('hex')}`;
        const existingOther = await Udhaar.findOne({ udhaarId }, null, opts).lean();
        if (existingOther && existingOther.storeId !== storeId) {
          throw new Error(`Udhaar ${udhaarId} belongs to another store`);
        }

        if (action === 'PAYMENT') {
          const doc = await Udhaar.findOne({ storeId, udhaarId }, null, opts);
          if (!doc) throw new Error(`Udhaar ${udhaarId} not found`);
          const payAmount = Math.round(Number(payload.amount || 0) * 100) / 100;
          if (!Number.isFinite(payAmount) || payAmount <= 0) throw new Error('Invalid payment amount');
          const paymentId = payload.paymentId ? String(payload.paymentId).trim() : `pay_${crypto.randomBytes(4).toString('hex')}`;
          if ((doc.payments || []).some((p) => p.paymentId === paymentId)) return;
          const current = computeUdhaarLedger(doc.toObject());
          if (current.balanceAmount <= 0) return;
          const appliedAmount = Math.min(payAmount, current.balanceAmount);
          const method = payload.method === 'CASH' ? 'CASH' : 'UPI_ASSISTED';
          const ref = String(payload.upiRef || '').trim();
          doc.payments.push({
            paymentId,
            amount: appliedAmount,
            method,
            upiRef: ref,
            note: String(payload.note || '').trim().slice(0, 200),
            recordedAt: payload.recordedAt ? new Date(payload.recordedAt) : new Date(),
          });
          const next = computeUdhaarLedger(doc.toObject());
          doc.paidAmount = next.paidAmount;
          doc.balanceAmount = next.balanceAmount;
          doc.status = next.status;
          if (ref) doc.upiRef = ref;
          if (next.balanceAmount <= 0) {
            doc.daysOverdue = 0;
            doc.settledAt = new Date();
          }
          await doc.save(opts);
          return;
        }

        if (action === 'SETTLE') {
          const doc = await Udhaar.findOne({ storeId, udhaarId }, null, opts);
          if (!doc) throw new Error(`Udhaar ${udhaarId} not found`);
          const current = computeUdhaarLedger(doc.toObject());
          const method = payload.method === 'CASH' ? 'CASH' : 'UPI_ASSISTED';
          const ref = String(payload.upiRef || '').trim();
          if (current.balanceAmount > 0) {
            doc.payments.push({
              paymentId: payload.paymentId || `pay_${crypto.randomBytes(4).toString('hex')}`,
              amount: current.balanceAmount,
              method,
              upiRef: ref,
              note: 'Final settlement',
              recordedAt: new Date(),
            });
          }
          doc.status = method === 'CASH' ? 'SETTLED_CASH' : 'SETTLED_ASSISTED_UPI';
          doc.paidAmount = current.amount;
          doc.balanceAmount = 0;
          doc.upiRef = ref;
          doc.daysOverdue = 0;
          doc.settledAt = new Date();
          await doc.save(opts);
          return;
        }
        const amt = Math.max(0, Number(payload.amount || 0));
        await Udhaar.findOneAndUpdate(
          { storeId, udhaarId },
          {
            $set: {
              udhaarId,
              storeId,
              customerId: String(payload.customerId || '').trim(),
              amount: amt,
              paidAmount: Math.max(0, Number(payload.paidAmount || 0)),
              balanceAmount: payload.balanceAmount !== undefined ? Math.max(0, Number(payload.balanceAmount)) : amt,
              daysOverdue: Math.max(0, Number(payload.daysOverdue || 0)),
              note: payload.note || '',
              status: payload.status || 'PENDING',
              upiRef: payload.upiRef || '',
            },
          },
          { upsert: true, new: true, ...opts }
        );
        return;
      }

      if (entity === 'customer') {
        const customerId = payload.customerId ? String(payload.customerId).trim() : `cust_${crypto.randomBytes(4).toString('hex')}`;
        const existingOther = await Customer.findOne({ customerId }, null, opts).lean();
        if (existingOther && existingOther.storeId !== storeId) {
          throw new Error(`Customer ${customerId} belongs to another store`);
        }
        await Customer.findOneAndUpdate(
          { storeId, customerId },
          {
            $set: {
              customerId,
              storeId,
              name: String(payload.name || 'Customer').trim(),
              phone: String(payload.phone || '').trim(),
              usualItem: payload.usualItem || '',
              notes: payload.notes || '',
            },
          },
          { upsert: true, new: true, ...opts }
        );
        return;
      }

      if (entity === 'nudge' && payload.customerId) {
        const customer = await Customer.findOne({ storeId, customerId: payload.customerId }, null, opts);
        if (!customer) throw new Error(`Customer ${payload.customerId} not found`);
        const nudgeId = payload.nudgeId || `ndg_${crypto.randomBytes(4).toString('hex')}`;
        if (customer.nudges.some((n) => n.nudgeId === nudgeId)) return;

        const message = String(payload.message || '').trim();
        customer.nudges.push({
          nudgeId,
          storeId,
          customerId: customer.customerId,
          channel: ['WHATSAPP', 'SMS', 'IN_PERSON'].includes(payload.channel) ? payload.channel : 'WHATSAPP',
          offerAmount: Math.max(0, Number(payload.offerAmount || 0)),
          message,
          waUrl: payload.waUrl || buildWhatsAppUrl(customer.phone, message),
          sentAt: payload.sentAt ? new Date(payload.sentAt) : new Date(),
        });
        await customer.save(opts);
        return;
      }

      if (entity === 'store') {
        const updates = {};
        for (const key of ['name', 'ownerName', 'storeType', 'gstin', 'location', 'whatsappNumber', 'upiId', 'openingHours', 'tagline', 'logoUrl', 'logoStorageKey', 'defaultAttributionDays']) {
          if (payload[key] !== undefined) updates[key] = payload[key];
        }
        await Store.findOneAndUpdate({ storeId }, { $set: { storeId, ...updates } }, { upsert: true, ...opts });
      }
    },
  };
}

/**
 * Idempotent push processor keyed by unique client_op_id.
 * Uses MongoDB replica-set transactions when available so SyncOperation reservation
 * and domain writes commit or abort atomically. Duplicate-key (11000) races return ACK_DUPLICATE.
 */
export async function pushOperations(storeId, ops = [], adapter = createTransactionalAdapter()) {
  const results = [];
  const runTx = typeof adapter.runInTransaction === 'function'
    ? (fn) => adapter.runInTransaction(fn)
    : (fn) => fn(null);

  for (const op of ops) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      results.push({ client_op_id: null, status: 'INVALID', message: 'Each operation must be an object' });
      continue;
    }

    const rawId = typeof op.client_op_id === 'string' ? op.client_op_id.trim() : '';
    if (!rawId || rawId.length > MAX_OP_ID_LENGTH) {
      results.push({
        client_op_id: rawId || null,
        status: 'INVALID',
        message: 'A valid client_op_id (1-128 chars) is required',
      });
      continue;
    }

    const clientTsDate = op.clientTs ? new Date(op.clientTs) : new Date();
    const safeClientTs = Number.isFinite(clientTsDate.getTime()) ? clientTsDate : new Date();
    const entity = String(op.entity || 'generic');
    const action = String(op.action || 'UPSERT');
    const payload = op.payload && typeof op.payload === 'object' ? op.payload : {};

    try {
      const outcome = await runTx(async (session) => {
        const existing = await adapter.findOp(rawId, session);
        if (existing) {
          return {
            client_op_id: rawId,
            status: 'ACK_DUPLICATE',
            entity: existing.entity,
            action: existing.action,
          };
        }

        await adapter.saveOp(
          {
            client_op_id: rawId,
            storeId,
            entity,
            action,
            payload,
            clientTs: safeClientTs,
            status: 'APPLIED',
          },
          session
        );

        await adapter.applyDomainMutation(storeId, { ...op, client_op_id: rawId }, session);
        return {
          client_op_id: rawId,
          status: 'APPLIED',
          entity,
          action,
        };
      });

      results.push(outcome);
    } catch (err) {
      if (err && err.code === 11000) {
        results.push({
          client_op_id: rawId,
          status: 'ACK_DUPLICATE',
          entity,
          action,
        });
        continue;
      }

      if (typeof adapter.markOpConflict === 'function') {
        await adapter.markOpConflict(rawId, err.message).catch(() => {});
      }

      results.push({
        client_op_id: rawId,
        status: 'CONFLICT',
        entity,
        action,
        message: err.message,
      });
    }
  }
  return results;
}

export async function pullChanges(storeId, sinceIso = '') {
  let sinceDate = new Date(0);
  if (sinceIso !== undefined && sinceIso !== null && String(sinceIso).trim() !== '') {
    const parsed = new Date(String(sinceIso).trim());
    if (!Number.isFinite(parsed.getTime())) {
      throw new ApiError(400, 'since must be a valid ISO timestamp', 'VALIDATION_ERROR');
    }
    sinceDate = parsed;
  }

  const filter = { storeId, updatedAt: { $gt: sinceDate } };

  const [products, customers, orders, rawUdhaar, store] = await Promise.all([
    Product.find(filter).sort({ updatedAt: 1 }).lean(),
    Customer.find(filter).sort({ updatedAt: 1 }).lean(),
    Order.find(filter).sort({ updatedAt: 1 }).lean(),
    Udhaar.find(filter).sort({ updatedAt: 1 }).lean(),
    Store.findOne({ storeId, updatedAt: { $gt: sinceDate } }).lean(),
  ]);
  const udhaar = rawUdhaar.map((u) => ({ ...u, ...computeUdhaarLedger(u) }));

  return {
    storeId,
    since: sinceDate.toISOString(),
    serverTs: new Date().toISOString(),
    changes: {
      products,
      customers,
      orders,
      udhaar,
      store: store || null,
    },
    counts: {
      products: products.length,
      customers: customers.length,
      orders: orders.length,
      udhaar: udhaar.length,
      store: store ? 1 : 0,
    },
  };
}
