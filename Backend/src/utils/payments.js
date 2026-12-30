import crypto from 'node:crypto';
import { env } from '../config/environment.js';

export function buildUpiDeepLink({ upiId, payeeName, amount, txnRef, note = 'StoreSnap Order' }) {
  const cleanedId = String(upiId || '').trim();
  if (!cleanedId) return '';
  const params = new URLSearchParams({
    pa: cleanedId,
    pn: String(payeeName || 'StoreSnap').slice(0, 50),
    cu: 'INR',
    tn: String(note).slice(0, 50),
  });
  const numericAmount = Number(amount);
  if (Number.isFinite(numericAmount) && numericAmount > 0) {
    params.set('am', numericAmount.toFixed(2));
  }
  if (txnRef) {
    params.set('tr', String(txnRef).slice(0, 35));
  }
  return `upi://pay?${params.toString()}`;
}

export function isPaymentGatewayConfigured() {
  return Boolean(
    env.paymentGatewayProvider &&
      env.paymentGatewayProvider !== 'assisted_upi' &&
      env.paymentWebhookSecret
  );
}

/**
 * Constant-time HMAC-SHA256 verification for optional licensed payment gateway webhooks
 * (e.g., Razorpay / Cashfree). Returns false when no webhook secret is configured.
 */
export function verifyPaymentWebhookSignature(rawBody, signatureHeader, secret = env.paymentWebhookSecret) {
  if (!secret || !signatureHeader || !rawBody) return false;
  const payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const actual = String(signatureHeader).trim().toLowerCase();
  if (expected.length !== actual.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
  } catch {
    return false;
  }
}
