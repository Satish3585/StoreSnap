import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/services/authService.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
} from '../src/utils/generateToken.js';
import {
  validateRegister,
  validateLogin,
  validateForgotPassword,
  validateResetPassword,
  normalizeIndianMobile,
} from '../src/validators/authValidator.js';
import { tenantGuard, requireRole } from '../src/middleware/authMiddleware.js';
import { simpleRateLimit, resetAllRateLimiters } from '../src/middleware/rateLimitMiddleware.js';
import { logger } from '../src/utils/logger.js';

function runMiddleware(mw, req) {
  return new Promise((resolve) => {
    const headers = {};
    const res = {
      statusCode: 200,
      body: null,
      setHeader(k, v) {
        headers[k] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve({ nextErr: null, res, headers, ended: true });
      },
    };
    mw(req, res, (err) => resolve({ nextErr: err || null, res, headers, ended: false }));
  });
}

test('hashPassword uses bcrypt cost >= 12 and rejects plaintext or legacy scrypt hashes', () => {
  const hash1 = hashPassword('StoreSnap@2026');
  const hash2 = hashPassword('StoreSnap@2026');

  assert.match(hash1, /^\$2[aby]\$12\$/);
  assert.notEqual(hash1, hash2);
  assert.equal(verifyPassword('StoreSnap@2026', hash1), true);
  assert.equal(verifyPassword('WrongPassword', hash1), false);
  assert.equal(verifyPassword('StoreSnap@2026', 'StoreSnap@2026'), false);
  assert.equal(verifyPassword('StoreSnap@2026', 'scrypt:abc:def'), false);
});

test('access and refresh JWTs are strictly typed and cannot be interchanged', () => {
  const access = generateAccessToken({ id: 'u123', email: 'owner@storesnap.in', storeId: 'store_ankali_01', role: 'owner' });
  const refresh = generateRefreshToken({ userId: 'u123', storeId: 'store_ankali_01', role: 'owner' });

  const decodedAccess = verifyAccessToken(access);
  assert.equal(decodedAccess.id, 'u123');
  assert.equal(decodedAccess.typ, 'access');

  const decodedRefresh = verifyRefreshToken(refresh.token);
  assert.equal(decodedRefresh.jti, refresh.jti);
  assert.equal(refresh.tokenHash, hashToken(refresh.token));

  assert.throws(() => verifyAccessToken(refresh.token));
  assert.throws(() => verifyRefreshToken(access));
  assert.throws(() => verifyAccessToken(`${access}tampered`));
});

test('auth validators reject malformed registration, mobile, mismatch, and reset payloads', () => {
  assert.match(validateRegister({ name: 'A', email: 'bad', password: '123' }), /name/);
  assert.match(validateRegister({ name: 'Rajesh', email: 'bad', password: 'password123' }), /email/);
  assert.match(validateRegister({ name: 'Rajesh', email: 'ok@storesnap.in', phone: '12345', password: 'password123' }), /mobile/);
  assert.match(validateRegister({ name: 'Rajesh', email: 'ok@storesnap.in', password: '123' }), /6 characters/);
  assert.match(validateRegister({ name: 'Rajesh', email: 'ok@storesnap.in', password: 'password123', confirmPassword: 'other' }), /match/);
  assert.equal(
    validateRegister({
      name: 'Rajesh',
      email: 'ok@storesnap.in',
      phone: '9845012345',
      password: 'password123',
      confirmPassword: 'password123',
    }),
    null
  );

  assert.equal(normalizeIndianMobile('9845012345'), '+919845012345');
  assert.equal(normalizeIndianMobile('+91 98450-12345'), '+919845012345');
  assert.equal(normalizeIndianMobile('09845012345'), '+919845012345');
  assert.equal(normalizeIndianMobile('1234567890'), '');

  assert.match(validateLogin({ email: '', password: '' }), /email/);
  assert.match(validateLogin({ email: 'ok@storesnap.in', password: '' }), /password/);
  assert.equal(validateLogin({ email: 'ok@storesnap.in', password: 'secret' }), null);

  assert.match(validateForgotPassword({ identifier: '' }), /email/);
  assert.match(validateForgotPassword({ identifier: 'not-valid' }), /email/);
  assert.equal(validateForgotPassword({ identifier: 'owner@storesnap.in' }), null);
  assert.equal(validateForgotPassword({ identifier: '9845012345' }), null);

  assert.match(validateResetPassword({ token: 'short', password: 'password123' }), /token/);
  assert.match(validateResetPassword({ token: 'a'.repeat(32), password: '123' }), /6 characters/);
  assert.match(validateResetPassword({ token: 'a'.repeat(32), password: 'password123', confirmPassword: 'nope' }), /match/);
  assert.equal(validateResetPassword({ token: 'a'.repeat(32), password: 'password123', confirmPassword: 'password123' }), null);
});

test('tenantGuard and requireRole enforce multi-tenant isolation and owner RBAC', async () => {
  const demoGuard = tenantGuard({ required: false });
  const reqDemo = { query: { storeId: 'store_ankali_01' } };
  await runMiddleware(demoGuard, reqDemo);
  assert.equal(reqDemo.scopedStoreId, 'store_ankali_01');

  const crossRes = await runMiddleware(demoGuard, {
    user: { id: 'u1', storeId: 'store_ankali_01', role: 'owner' },
    query: { storeId: 'store_other_99' },
  });
  assert.equal(crossRes.nextErr?.statusCode, 403);
  assert.equal(crossRes.nextErr?.code, 'FORBIDDEN_TENANT');

  const strictRes = await runMiddleware(tenantGuard({ required: true }), { query: { storeId: 'store_ankali_01' } });
  assert.equal(strictRes.nextErr?.statusCode, 401);

  const ownerOnly = requireRole('owner');
  const staffBlocked = await runMiddleware(ownerOnly, { user: { id: 'u2', role: 'staff', storeId: 'store_ankali_01' } });
  assert.equal(staffBlocked.nextErr?.statusCode, 403);
  assert.equal(staffBlocked.nextErr?.code, 'FORBIDDEN_ROLE');

  const ownerAllowed = await runMiddleware(ownerOnly, { user: { id: 'u1', role: 'owner', storeId: 'store_ankali_01' } });
  assert.equal(ownerAllowed.nextErr, null);
});

test('simpleRateLimit uses Redis when available and evicts old keys in memory fallback', async () => {
  const counts = new Map();
  const fakeRedis = {
    async incr(key) {
      const next = (counts.get(key) || 0) + 1;
      counts.set(key, next);
      return next;
    },
    async pExpire() {},
  };

  const redisLimiter = simpleRateLimit({ windowMs: 60000, max: 1, redisClientProvider: () => fakeRedis });
  const rr1 = await runMiddleware(redisLimiter, { ip: '192.0.2.1' });
  const rr2 = await runMiddleware(redisLimiter, { ip: '192.0.2.1' });
  assert.equal(rr1.headers['X-RateLimit-Store'], 'redis');
  assert.equal(rr1.ended, false);
  assert.equal(rr2.ended, true);
  assert.equal(rr2.res.statusCode, 429);

  const memLimiter = simpleRateLimit({ windowMs: 60000, max: 2, maxKeys: 2, redisClientProvider: () => null });
  await runMiddleware(memLimiter, { ip: '10.0.0.1' });
  await runMiddleware(memLimiter, { ip: '10.0.0.1' });
  const m3 = await runMiddleware(memLimiter, { ip: '10.0.0.1' });
  assert.equal(m3.res.statusCode, 429);
  assert.ok(Number(m3.headers['Retry-After']) >= 1);

  await runMiddleware(memLimiter, { ip: '10.0.0.2' });
  await runMiddleware(memLimiter, { ip: '10.0.0.3' });
  const evicted = await runMiddleware(memLimiter, { ip: '10.0.0.1' });
  assert.equal(evicted.ended, false);
  resetAllRateLimiters();
});

test('logger.redact scrubs passwords, tokens, emails, and phones', () => {
  const redacted = logger.redact({
    email: 'owner@storesnap.in',
    phone: '9845012345',
    passwordHash: '$2a$12$secret',
    authorization: 'Bearer abc',
    nested: { upiRef: 'UTR123456', safe: 'ok' },
  });
  assert.equal(redacted.email, 'ow***@storesnap.in');
  assert.equal(redacted.phone, '***2345');
  assert.equal(redacted.passwordHash, '[REDACTED]');
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.nested.upiRef, '[REDACTED]');
  assert.equal(redacted.nested.safe, 'ok');
});
