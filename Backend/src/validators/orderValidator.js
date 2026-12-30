const ALLOWED_PAYMENT_MODES = new Set(['UPI_ASSISTED', 'UDHAAR', 'CASH']);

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
  if (body.orderedAt !== undefined && body.orderedAt !== '') {
    const dt = new Date(body.orderedAt);
    if (!Number.isFinite(dt.getTime())) return 'orderedAt must be a valid ISO date';
  }
  if (body.items !== undefined) {
    if (!Array.isArray(body.items)) return 'items must be an array';
    for (const item of body.items) {
      if (!item || !item.name || Number(item.qty) <= 0 || Number(item.price) < 0) {
        return 'Each order item requires name, positive qty, and non-negative price';
      }
    }
  }
  return null;
}
