import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/environment.js';

export function generateAccessToken(payload, expiresIn = env.accessTokenTtl) {
  return jwt.sign({ ...payload, typ: 'access' }, env.jwtSecret, { expiresIn });
}

export function generateToken(payload, expiresIn = env.accessTokenTtl) {
  return generateAccessToken(payload, expiresIn);
}

export function generateRefreshToken({ userId, storeId, role, familyId }) {
  const jti = crypto.randomUUID();
  const expiresIn = `${env.refreshTokenTtlDays}d`;
  const token = jwt.sign(
    { id: String(userId), storeId, role, jti, familyId: familyId || crypto.randomUUID(), typ: 'refresh' },
    env.jwtRefreshSecret,
    { expiresIn }
  );
  const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 86400000);
  return { token, jti, expiresAt, tokenHash: hashToken(token) };
}

export function verifyAccessToken(token) {
  const decoded = jwt.verify(token, env.jwtSecret);
  if (decoded.typ && decoded.typ !== 'access') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

export function verifyToken(token) {
  return verifyAccessToken(token);
}

export function verifyRefreshToken(token) {
  const decoded = jwt.verify(token, env.jwtRefreshSecret);
  if (decoded.typ !== 'refresh' || !decoded.jti) {
    throw new Error('Invalid refresh token');
  }
  return decoded;
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
