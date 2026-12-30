const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function isValidPrice(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidEmail(value) {
  return EMAIL_RE.test(String(value || '').trim().toLowerCase());
}

/**
 * Normalizes an Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Accepts 10 digits starting with 6-9, with optional leading 0, 91, or +91.
 * Returns empty string if invalid.
 */
export function normalizeIndianMobile(value) {
  const cleaned = String(value || '').replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  const match = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return match ? `+91${match[1]}` : '';
}

export function isValidPhone(value) {
  return Boolean(normalizeIndianMobile(value));
}

export function isValidIsoDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidUpiId(value) {
  if (!value) return true;
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(String(value).trim());
}
