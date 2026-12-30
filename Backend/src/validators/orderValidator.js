const ALLOWED_PAYMENT_MODES = new Set(['UPI_ASSISTED', 'UDHAAR', 'CASH']);
const UPI_REF_RE = /^[A-Za-z0-9\-_]{6,40}$/;

export function validateOrder(body = {}) {
  if (!body.customerId || typeof body.customerId !== 'string' || !body.customerId.trim()) {
    return 'customerId is required';
  }
  const totalAmount = Number(body.totalAmount);
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    return 'A positive totalAmount is required';
  }
  if (body.paymentMode && !ALLOWED_PAYMENT_MODES.has(body.paymentMode)) {
    return 'paymentMode must be UPI_ASSISTED, UDHAAR, or CASH';
  }
  if (body.upiRef !== undefined && String(body.upiRef).trim() !== '' && !UPI_REF_RE.test(String(body.upiRef).trim())) {
    return 'upiRef must be 6-40 alphanumeric characters (UTR / reference ID)';
  }
  if (body.orderedAt !== undefined && body.orderedAt !== '') {
    const dt = new Date(body.orderedAt);
    if (!Number.isFinite(dt.getTime())) return 'orderedAt must be a valid ISO date';
  }
  if (body.items !== undefined) {
    if (!Array.isArray(body.items) || body.items.length === 0) return 'items must be a non-empty array';
    for (const item of body.items) {
      const q = Number(item?.qty);
      const p = Number(item?.price);
      if (!item || !String(item.name || '').trim() || !Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p < 0) {
        return 'Each order item requires name, positive qty, and non-negative price';
      }
    }
  }
  return null;
}
