import * as orderService from '../services/orderService.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import { env } from '../config/environment.js';
import { toCsv } from '../utils/csv.js';

function resolveStoreId(value, req) {
  return value ? assertValidStoreId(value) : req.scopedStoreId || env.defaultStoreId;
}

export const list = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    const result = await orderService.getOrdersByStore(storeId, {
      paymentMode: req.query.paymentMode || '',
      status: req.query.status || '',
      orderStatus: req.query.orderStatus || '',
      page: hasPaging ? req.query.page || 1 : undefined,
      limit: hasPaging ? req.query.limit || 50 : undefined,
    });
    if (hasPaging) {
      res.setHeader('X-Total-Count', String(result.total));
      res.setHeader('X-Page', String(result.page));
      res.setHeader('X-Limit', String(result.limit));
      return res.json(req.query.paginate === 'true' ? result : result.items);
    }
    return res.json(result);
  } catch (e) {
    return next(e);
  }
};

export const exportCsv = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const rows = await orderService.getOrdersByStore(storeId);
    const csv = toCsv(rows, [
      { key: 'orderId', label: 'Order ID' },
      { key: 'customerId', label: 'Customer ID' },
      {
        label: 'Items',
        get: (r) => (r.items || []).map((it) => `${it.name} x${it.qty} @${it.price}`).join('; '),
      },
      { key: 'totalAmount', label: 'Total Amount (INR)' },
      { key: 'orderStatus', label: 'Order Status' },
      { key: 'paymentMode', label: 'Payment Mode' },
      { key: 'reconciliationStatus', label: 'Reconciliation Status' },
      { key: 'upiRef', label: 'UPI Reference / UTR' },
      { key: 'orderedAt', label: 'Ordered At' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${storeId}-orders.csv"`);
    res.send(csv);
  } catch (e) {
    next(e);
  }
};

export const create = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId, req);
    res.status(201).json(await orderService.createOrder({ ...req.body, storeId }));
  } catch (e) {
    next(e);
  }
};

export const reconcile = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    res.json(await orderService.reconcileOrderUpi(storeId, req.params.orderId, req.body?.upiRef));
  } catch (e) {
    next(e);
  }
};

export const updateStatus = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    res.json(await orderService.updateOrderStatus(storeId, req.params.orderId, req.body?.orderStatus));
  } catch (e) {
    next(e);
  }
};
