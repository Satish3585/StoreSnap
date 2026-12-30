const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/**
 * Normalizes an Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Accepts 10 digits starting with 6-9, optional leading 0, 91, or +91.
 * Returns empty string if invalid.
 */
export function normalizeIndianMobile(value = '') {
  const cleaned = String(value || '').replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  const match = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return match ? `+91${match[1]}` : '';
}

export function isValidEmailFormat(value = '') {
  return EMAIL_RE.test(String(value || '').trim().toLowerCase());
}

export function validateRegister(body = {}) {
  if (!body.name || typeof body.name !== 'string' || body.name.trim().length < 2) {
    return 'name must be at least 2 characters';
  }
  if (!body.email || !isValidEmailFormat(body.email)) {
    return 'A valid email address is required';
  }
  if (body.phone !== undefined && String(body.phone).trim() !== '' && !normalizeIndianMobile(body.phone)) {
    return 'Enter a valid 10-digit Indian mobile number (e.g., 9845012345 or +919845012345)';
  }
  if (!body.password || String(body.password).length < 6) {
    return 'password must be at least 6 characters';
  }
  if (body.confirmPassword !== undefined && String(body.confirmPassword) !== String(body.password)) {
    return 'Passwords do not match';
  }
  return null;
}

export function validateLogin(body = {}) {
  if (!body.email || !isValidEmailFormat(body.email)) {
    return 'A valid email address is required';
  }
  if (!body.password || String(body.password).length < 1) {
    return 'password is required';
  }
  return null;
}

export function validateForgotPassword(body = {}) {
  const raw = String(body.identifier || body.email || body.phone || '').trim();
  if (!raw) {
    return 'Enter your registered email address or 10-digit mobile number';
  }
  const isEmail = isValidEmailFormat(raw);
  const isPhone = Boolean(normalizeIndianMobile(raw));
  if (!isEmail && !isPhone) {
    return 'Enter a valid email address or 10-digit Indian mobile number';
  }
  return null;
}

export function validateResetPassword(body = {}) {
  const token = String(body.token || '').trim();
  if (!token || token.length < 16) {
    return 'A valid reset token is required';
  }
  if (!body.password || String(body.password).length < 6) {
    return 'password must be at least 6 characters';
  }
  if (body.confirmPassword !== undefined && String(body.confirmPassword) !== String(body.password)) {
    return 'Passwords do not match';
  }
  return null;
}
