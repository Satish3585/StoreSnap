const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealIsoCalendarDate(value) {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isSafeImageUrl(value) {
  const s = String(value || '').trim();
  if (!s) return true;
  if (s.startsWith('/api/products/photo/')) return !s.includes('..');
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateProduct(body = {}) {
  if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
    return 'Product name is required';
  }
  const price = Number(body.price);
  if (!Number.isFinite(price) || price <= 0) {
    return 'A positive numeric price is required';
  }
  if (body.stockQty !== undefined) {
    const qty = Number(body.stockQty);
    if (!Number.isFinite(qty) || qty < 0) {
      return 'stockQty cannot be negative';
    }
  }
  if (body.lowStockThreshold !== undefined) {
    const threshold = Number(body.lowStockThreshold);
    if (!Number.isFinite(threshold) || threshold < 0) {
      return 'lowStockThreshold cannot be negative';
    }
  }
  if (body.expiryDate && !isRealIsoCalendarDate(String(body.expiryDate))) {
    return 'expiryDate must be a valid YYYY-MM-DD calendar date';
  }
  if (body.imageUrl !== undefined && !isSafeImageUrl(body.imageUrl)) {
    return 'imageUrl must be an http(s) URL or a valid product photo path';
  }
  if (body.photoStorageKey !== undefined && String(body.photoStorageKey).includes('..')) {
    return 'Invalid photoStorageKey';
  }
  return null;
}

export function validateProductUpdate(body = {}) {
  if (body.name !== undefined && (!String(body.name).trim())) {
    return 'Product name cannot be empty';
  }
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price <= 0) {
      return 'A positive numeric price is required';
    }
  }
  if (body.stockQty !== undefined) {
    const qty = Number(body.stockQty);
    if (!Number.isFinite(qty) || qty < 0) {
      return 'stockQty cannot be negative';
    }
  }
  if (body.lowStockThreshold !== undefined) {
    const threshold = Number(body.lowStockThreshold);
    if (!Number.isFinite(threshold) || threshold < 0) {
      return 'lowStockThreshold cannot be negative';
    }
  }
  if (body.expiryDate !== undefined && body.expiryDate !== '' && !isRealIsoCalendarDate(String(body.expiryDate))) {
    return 'expiryDate must be a valid YYYY-MM-DD calendar date';
  }
  if (body.imageUrl !== undefined && !isSafeImageUrl(body.imageUrl)) {
    return 'imageUrl must be an http(s) URL or a valid product photo path';
  }
  if (body.photoStorageKey !== undefined && String(body.photoStorageKey).includes('..')) {
    return 'Invalid photoStorageKey';
  }
  return null;
}
