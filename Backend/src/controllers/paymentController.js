import Store from '../models/Store.js';
import ApiError from '../utils/ApiError.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import { env } from '../config/environment.js';
import {
  buildUpiDeepLink,
  isPaymentGatewayConfigured,
  verifyPaymentWebhookSignature,
} from '../utils/payments.js';
import { reconcileOrderUpi } from '../services/orderService.js';

function resolveStoreId(value, req) {
  return value ? assertValidStoreId(value) : req.scopedStoreId || env.defaultStoreId;
}

export const getUpiLink = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const store = await Store.findOne({ storeId }).lean();
    const upiId = String(req.query.upiId || store?.upiId || '').trim();
    if (!upiId) {
      throw new ApiError(400, 'Configure a store UPI ID first to generate payment links', 'UPI_NOT_CONFIGURED');
    }

    const amount = req.query.amount !== undefined && req.query.amount !== '' ? Number(req.query.amount) : undefined;
    if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0)) {
      throw new ApiError(400, 'amount must be positive when provided', 'VALIDATION_ERROR');
    }

    const txnRef = String(req.query.txnRef || `SS${Date.now()}`).trim();
    const payeeName = store?.name || 'StoreSnap Store';
    const upiUrl = buildUpiDeepLink({ upiId, payeeName, amount, txnRef });

    res.json({
      storeId,
      upiId,
      payeeName,
      amount: amount ?? null,
      txnRef,
      upiUrl,
      verificationMode: isPaymentGatewayConfigured()
        ? 'gateway_webhook_hmac'
        : 'Assisted UPI reconciliation',
    });
  } catch (e) {
    next(e);
  }
};

export const handleWebhook = async (req, res, next) => {
  try {
    if (!isPaymentGatewayConfigured()) {
      return res.status(503).json({
        error: 'GATEWAY_NOT_CONFIGURED',
        message:
          'Automated payment gateway webhooks are not configured. Use Assisted UPI reconciliation (manual/UTR match).',
      });
    }

    const sig = req.headers['x-razorpay-signature'] || req.headers['x-webhook-signature'] || '';
    const valid = verifyPaymentWebhookSignature(req.rawBody || JSON.stringify(req.body || {}), sig);
    if (!valid) {
      throw new ApiError(401, 'Invalid webhook HMAC signature', 'INVALID_SIGNATURE');
    }

    const { storeId, orderId, upiRef } = req.body || {};
    if (storeId && orderId && upiRef) {
      const updated = await reconcileOrderUpi(String(storeId), String(orderId), String(upiRef));
      return res.json({ ok: true, orderId: updated.orderId, status: updated.reconciliationStatus });
    }
    return res.json({ ok: true, ignored: true });
  } catch (e) {
    return next(e);
  }
};
