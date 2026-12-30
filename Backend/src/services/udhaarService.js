import crypto from 'node:crypto';
import Udhaar from '../models/Udhaar.js';
import ApiError from '../utils/ApiError.js';

const ALLOWED_SETTLE_METHODS = new Set(['UPI_ASSISTED', 'CASH']);

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

/**
 * Pure append-only ledger calculator.
 * Never mutates historical payments; derives paidAmount, balanceAmount, and status cleanly.
 */
export function computeUdhaarLedger(entry) {
  const total = roundMoney(entry?.amount);
  const payments = Array.isArray(entry?.payments) ? entry.payments : [];
  const legacySettled =
    entry?.status === 'SETTLED_CASH' || entry?.status === 'SETTLED_ASSISTED_UPI';

  const paymentSum = roundMoney(payments.reduce((sum, p) => sum + Number(p?.amount || 0), 0));
  const paidAmount = payments.length > 0 ? Math.min(total, paymentSum) : legacySettled ? total : 0;
  const balanceAmount = roundMoney(Math.max(0, total - paidAmount));

  let status = entry?.status || 'PENDING';
  if (balanceAmount <= 0 && total > 0) {
    const lastMethod = payments[payments.length - 1]?.method;
    if (status === 'PENDING' || status === 'PARTIAL') {
      status = lastMethod === 'CASH' ? 'SETTLED_CASH' : 'SETTLED_ASSISTED_UPI';
    }
  } else if (paidAmount > 0) {
    status = 'PARTIAL';
  } else {
    status = 'PENDING';
  }

  return {
    amount: total,
    paidAmount,
    balanceAmount,
    status,
    payments,
  };
}

export async function getUdhaarByStore(storeId) {
  const rows = await Udhaar.find({ storeId }).sort({ status: 1, daysOverdue: -1, createdAt: -1 }).lean();
  return rows.map((row) => ({ ...row, ...computeUdhaarLedger(row) }));
}

export async function createUdhaar(payload) {
  const storeId = payload.storeId;
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
  if (!payload.customerId || !String(payload.customerId).trim()) {
    throw new ApiError(400, 'customerId is required', 'VALIDATION_ERROR');
  }
  const amount = roundMoney(payload.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ApiError(400, 'A positive amount is required', 'VALIDATION_ERROR');
  }

  let dueDate = new Date(Date.now() + 7 * 86400000);
  if (payload.dueDate !== undefined && payload.dueDate !== '') {
    const parsed = new Date(payload.dueDate);
    if (!Number.isFinite(parsed.getTime())) {
      throw new ApiError(400, 'dueDate must be a valid date', 'VALIDATION_ERROR');
    }
    dueDate = parsed;
  }

  const daysOverdue = payload.daysOverdue !== undefined ? Number(payload.daysOverdue) : 0;
  if (!Number.isFinite(daysOverdue) || daysOverdue < 0) {
    throw new ApiError(400, 'daysOverdue cannot be negative', 'VALIDATION_ERROR');
  }

  const udhaarId = (payload.udhaarId && String(payload.udhaarId).trim()) || `udh_${crypto.randomBytes(4).toString('hex')}`;
  const existing = await Udhaar.findOne({ udhaarId }).lean();
  if (existing && existing.storeId !== storeId) {
    throw new ApiError(409, 'udhaarId already belongs to another store', 'CROSS_STORE_CONFLICT');
  }

  const created = await Udhaar.findOneAndUpdate(
    { udhaarId, storeId },
    {
      $setOnInsert: {
        udhaarId,
        storeId,
        customerId: String(payload.customerId).trim(),
        amount,
        paidAmount: 0,
        balanceAmount: amount,
        payments: [],
        daysOverdue,
        dueDate,
        note: payload.note ? String(payload.note).trim() : '',
        status: 'PENDING',
        upiRef: '',
      },
    },
    { upsert: true, new: true }
  ).lean();
  return { ...created, ...computeUdhaarLedger(created) };
}

/**
 * Append-only partial or full repayment entry on an existing Udhaar record.
 * Validates 0 < amount <= remainingBalance and preserves all prior payment rows untouched.
 */
export async function recordUdhaarPayment(
  udhaarId,
  { amount, method = 'UPI_ASSISTED', upiRef = '', note = '', paymentId, storeId } = {}
) {
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
  if (!ALLOWED_SETTLE_METHODS.has(method)) {
    throw new ApiError(400, 'method must be UPI_ASSISTED or CASH', 'VALIDATION_ERROR');
  }

  const numericAmount = roundMoney(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new ApiError(400, 'Payment amount must be greater than zero', 'VALIDATION_ERROR');
  }

  const cleanedRef = String(upiRef || '').trim();
  if (method === 'UPI_ASSISTED' && !cleanedRef) {
    throw new ApiError(
      400,
      'Enter the UPI reference / UTR (or select Cash) for Assisted UPI reconciliation',
      'VALIDATION_ERROR'
    );
  }

  const doc = await Udhaar.findOne({ udhaarId, storeId });
  if (!doc) throw new ApiError(404, 'Udhaar entry not found', 'NOT_FOUND');

  const safePaymentId = (paymentId && String(paymentId).trim()) || `pay_${crypto.randomBytes(4).toString('hex')}`;
  if ((doc.payments || []).some((p) => p.paymentId === safePaymentId)) {
    const plain = doc.toObject();
    return { ...plain, ...computeUdhaarLedger(plain) };
  }

  const current = computeUdhaarLedger(doc.toObject());
  if (current.balanceAmount <= 0) {
    throw new ApiError(409, 'This udhaar entry is already settled', 'ALREADY_SETTLED');
  }
  if (numericAmount > current.balanceAmount + 0.001) {
    throw new ApiError(
      400,
      `Payment amount (${numericAmount}) exceeds remaining balance (${current.balanceAmount})`,
      'OVERPAYMENT_REJECTED'
    );
  }

  const nextPayment = {
    paymentId: safePaymentId,
    amount: Math.min(numericAmount, current.balanceAmount),
    method,
    upiRef: cleanedRef,
    note: String(note || '').trim().slice(0, 200),
    recordedAt: new Date(),
  };

  doc.payments.push(nextPayment);
  const nextLedger = computeUdhaarLedger(doc.toObject());
  doc.paidAmount = nextLedger.paidAmount;
  doc.balanceAmount = nextLedger.balanceAmount;
  doc.status = nextLedger.status;
  if (cleanedRef) doc.upiRef = cleanedRef;
  if (nextLedger.balanceAmount <= 0) {
    doc.daysOverdue = 0;
    doc.settledAt = new Date();
  }
  await doc.save();

  const plain = doc.toObject();
  return { ...plain, ...nextLedger };
}

export async function settleUdhaar(udhaarId, { upiRef = '', method = 'UPI_ASSISTED', storeId } = {}) {
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
  if (!ALLOWED_SETTLE_METHODS.has(method)) {
    throw new ApiError(400, 'method must be UPI_ASSISTED or CASH', 'VALIDATION_ERROR');
  }

  const cleanedRef = String(upiRef || '').trim();
  if (method === 'UPI_ASSISTED' && !cleanedRef) {
    throw new ApiError(
      400,
      'Enter the UPI reference / UTR (or select Cash) to confirm Assisted UPI reconciliation',
      'VALIDATION_ERROR'
    );
  }

  const doc = await Udhaar.findOne({ udhaarId, storeId });
  if (!doc) throw new ApiError(404, 'Udhaar entry not found', 'NOT_FOUND');

  const current = computeUdhaarLedger(doc.toObject());
  if (current.balanceAmount > 0) {
    doc.payments.push({
      paymentId: `pay_${crypto.randomBytes(4).toString('hex')}`,
      amount: current.balanceAmount,
      method,
      upiRef: cleanedRef,
      note: 'Final settlement',
      recordedAt: new Date(),
    });
  }

  const status = method === 'CASH' ? 'SETTLED_CASH' : 'SETTLED_ASSISTED_UPI';
  doc.status = status;
  doc.paidAmount = current.amount;
  doc.balanceAmount = 0;
  doc.upiRef = cleanedRef;
  doc.daysOverdue = 0;
  doc.settledAt = new Date();
  await doc.save();

  const plain = doc.toObject();
  return { ...plain, ...computeUdhaarLedger(plain) };
}
