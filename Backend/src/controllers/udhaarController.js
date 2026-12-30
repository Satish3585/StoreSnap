import Udhaar from '../models/Udhaar.js';
import * as udhaarService from '../services/udhaarService.js';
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
    const statusFilter = req.query.status && req.query.status !== 'ALL' ? String(req.query.status) : '';

    if (hasPaging || statusFilter) {
      const query = { storeId };
      if (statusFilter) query.status = statusFilter;
      const cursor = Udhaar.find(query).sort({ status: 1, daysOverdue: -1, createdAt: -1 });
      if (hasPaging) {
        const safeLimit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
        const safePage = Math.max(1, Number(req.query.page || 1));
        cursor.skip((safePage - 1) * safeLimit).limit(safeLimit);
        const [rawItems, total] = await Promise.all([cursor.lean(), Udhaar.countDocuments(query)]);
        const items = rawItems.map((u) => ({ ...u, ...udhaarService.computeUdhaarLedger(u) }));
        res.setHeader('X-Total-Count', String(total));
        res.setHeader('X-Page', String(safePage));
        res.setHeader('X-Limit', String(safeLimit));
        return res.json(req.query.paginate === 'true' ? { items, total, page: safePage, limit: safeLimit } : items);
      }
      const rows = await cursor.lean();
      return res.json(rows.map((u) => ({ ...u, ...udhaarService.computeUdhaarLedger(u) })));
    }

    return res.json(await udhaarService.getUdhaarByStore(storeId));
  } catch (e) {
    return next(e);
  }
};

export const exportCsv = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const rows = await udhaarService.getUdhaarByStore(storeId);
    const csv = toCsv(rows, [
      { key: 'udhaarId', label: 'Udhaar ID' },
      { key: 'customerId', label: 'Customer ID' },
      { key: 'amount', label: 'Amount (INR)' },
      { key: 'paidAmount', label: 'Paid Amount (INR)' },
      { key: 'balanceAmount', label: 'Balance Amount (INR)' },
      { key: 'status', label: 'Status' },
      { key: 'daysOverdue', label: 'Days Overdue' },
      { key: 'upiRef', label: 'UPI Reference / UTR' },
      { key: 'note', label: 'Note' },
      { key: 'dueDate', label: 'Due Date' },
      { key: 'settledAt', label: 'Settled At' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${storeId}-udhaar.csv"`);
    res.send(csv);
  } catch (e) {
    next(e);
  }
};

export const create = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId, req);
    res.status(201).json(await udhaarService.createUdhaar({ ...req.body, storeId }));
  } catch (e) {
    next(e);
  }
};

export const settle = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    res.json(
      await udhaarService.settleUdhaar(req.params.udhaarId, {
        upiRef: req.body?.upiRef,
        method: req.body?.method || 'UPI_ASSISTED',
        storeId,
      })
    );
  } catch (e) {
    next(e);
  }
};

export const addPayment = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    res.status(201).json(
      await udhaarService.recordUdhaarPayment(req.params.udhaarId, {
        amount: req.body?.amount,
        method: req.body?.method || 'UPI_ASSISTED',
        upiRef: req.body?.upiRef,
        note: req.body?.note,
        paymentId: req.body?.paymentId,
        storeId,
      })
    );
  } catch (e) {
    next(e);
  }
};
