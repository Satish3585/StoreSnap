import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Store from '../models/Store.js';
import RefreshToken from '../models/RefreshToken.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import ApiError from '../utils/ApiError.js';
import { env } from '../config/environment.js';
import { normalizeIndianMobile, isValidEmailFormat } from '../validators/authValidator.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
} from '../utils/generateToken.js';

export function hashPassword(password) {
  return bcrypt.hashSync(String(password), env.bcryptCost);
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
    return bcrypt.compareSync(String(password), storedHash);
  }
  return false;
}

export function sanitizeUser(user) {
  return {
    id: user._id ? String(user._id) : undefined,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: String(user.role || 'owner').toLowerCase(),
    storeId: user.storeId,
    isActive: user.isActive !== false,
    createdAt: user.createdAt,
  };
}

async function issueSessionTokens(user, { familyId, userAgent = '', ip = '' } = {}) {
  const safeUser = sanitizeUser(user);
  const accessToken = generateAccessToken({
    id: safeUser.id,
    email: safeUser.email,
    storeId: safeUser.storeId,
    role: safeUser.role,
  });

  const refresh = generateRefreshToken({
    userId: safeUser.id,
    storeId: safeUser.storeId,
    role: safeUser.role,
    familyId,
  });

  await RefreshToken.create({
    jti: refresh.jti,
    userId: user._id,
    storeId: safeUser.storeId,
    tokenHash: refresh.tokenHash,
    familyId: familyId || crypto.randomUUID(),
    expiresAt: refresh.expiresAt,
    userAgent: String(userAgent || '').slice(0, 240),
    ip: String(ip || '').slice(0, 64),
  });

  return {
    user: safeUser,
    token: accessToken,
    accessToken,
    refreshToken: refresh.token,
    refreshExpiresAt: refresh.expiresAt,
  };
}

export async function register(
  { name, email, phone = '', password, storeId, storeName, storeType = 'kirana', location = '' },
  meta = {}
) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedPhone = phone ? normalizeIndianMobile(phone) || String(phone).trim() : '';

  const existing = await User.findOne({ email: normalizedEmail }).lean();
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
  }

  const assignedStoreId = (storeId && String(storeId).trim()) || `store_${crypto.randomBytes(4).toString('hex')}`;
  const passwordHash = hashPassword(password);

  const user = await User.create({
    name: String(name).trim(),
    email: normalizedEmail,
    phone: normalizedPhone,
    passwordHash,
    role: 'owner',
    storeId: assignedStoreId,
    lastLoginAt: new Date(),
  });

  await Store.findOneAndUpdate(
    { storeId: assignedStoreId },
    {
      $setOnInsert: {
        storeId: assignedStoreId,
        name: (storeName && String(storeName).trim()) || `${String(name).trim()}'s Store`,
        ownerName: String(name).trim(),
        ownerId: String(user._id),
        storeType: ['kirana', 'medical', 'general'].includes(storeType) ? storeType : 'kirana',
        whatsappNumber: normalizedPhone,
        location: String(location || '').trim(),
      },
    },
    { upsert: true, new: true }
  );

  return issueSessionTokens(user, meta);
}

export async function login({ email, password }, meta = {}) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail });
  if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
    throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }
  user.lastLoginAt = new Date();
  await user.save();

  return issueSessionTokens(user, meta);
}

export async function requestPasswordReset({ identifier, email, phone } = {}) {
  const raw = String(identifier || email || phone || '').trim();
  const safeResponse = {
    ok: true,
    message: 'If an account matches those details, password reset instructions have been prepared.',
  };

  let user = null;
  if (isValidEmailFormat(raw)) {
    user = await User.findOne({ email: raw.toLowerCase(), isActive: { $ne: false } });
  } else {
    const normalizedPhone = normalizeIndianMobile(raw);
    if (normalizedPhone) {
      const bare10 = normalizedPhone.slice(3);
      user = await User.findOne({
        phone: { $in: [normalizedPhone, bare10, `91${bare10}`, `0${bare10}`] },
        isActive: { $ne: false },
      });
    }
  }

  // Always return a non-enumerating response whether or not a matching account exists.
  if (!user) return safeResponse;

  await PasswordResetToken.updateMany(
    { userId: user._id, usedAt: null },
    { $set: { usedAt: new Date() } }
  );

  const plainToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  await PasswordResetToken.create({
    userId: user._id,
    tokenHash: hashToken(plainToken),
    expiresAt,
  });

  if (!env.isProd) {
    return {
      ...safeResponse,
      devResetToken: plainToken,
      expiresAt: expiresAt.toISOString(),
    };
  }
  return safeResponse;
}

export async function resetPassword({ token, password }) {
  const cleaned = String(token || '').trim();
  const tokenHash = hashToken(cleaned);

  const resetRecord = await PasswordResetToken.findOne({ tokenHash });
  if (!resetRecord || resetRecord.usedAt || resetRecord.expiresAt.getTime() <= Date.now()) {
    throw new ApiError(400, 'Reset token is invalid or has expired', 'INVALID_RESET_TOKEN');
  }

  const user = await User.findById(resetRecord.userId);
  if (!user || !user.isActive) {
    throw new ApiError(404, 'Account not found or inactive', 'NOT_FOUND');
  }

  user.passwordHash = hashPassword(password);
  await user.save();

  resetRecord.usedAt = new Date();
  await resetRecord.save();

  // Revoke all existing refresh token sessions after a password change.
  await RefreshToken.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );

  return { ok: true, message: 'Password updated. Please sign in with your new password.' };
}

export async function rotateRefreshToken(rawRefreshToken, meta = {}) {
  if (!rawRefreshToken) {
    throw new ApiError(401, 'Refresh token missing', 'REFRESH_MISSING');
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new ApiError(401, 'Invalid or expired refresh token', 'INVALID_REFRESH');
  }

  const incomingHash = hashToken(rawRefreshToken);
  const stored = await RefreshToken.findOne({ jti: decoded.jti });

  if (!stored || stored.tokenHash !== incomingHash) {
    throw new ApiError(401, 'Refresh token unrecognized', 'INVALID_REFRESH');
  }

  if (stored.revokedAt) {
    await RefreshToken.updateMany(
      { familyId: stored.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    throw new ApiError(401, 'Refresh token reuse detected. Please sign in again.', 'REFRESH_REUSED');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    throw new ApiError(401, 'Refresh token expired', 'REFRESH_EXPIRED');
  }

  const user = await User.findById(stored.userId);
  if (!user || !user.isActive) {
    throw new ApiError(401, 'Account unavailable', 'UNAUTHORIZED');
  }

  const nextSession = await issueSessionTokens(user, {
    familyId: stored.familyId,
    userAgent: meta.userAgent,
    ip: meta.ip,
  });

  stored.revokedAt = new Date();
  stored.replacedByJti = verifyRefreshToken(nextSession.refreshToken).jti;
  await stored.save();

  return nextSession;
}

export async function revokeRefreshToken(rawRefreshToken) {
  if (!rawRefreshToken) return { revoked: false };
  try {
    const decoded = verifyRefreshToken(rawRefreshToken);
    await RefreshToken.updateOne(
      { jti: decoded.jti, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    return { revoked: true };
  } catch {
    return { revoked: false };
  }
}

export async function createStaffAccount(ownerStoreId, { name, email, phone = '', password }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedPhone = phone ? normalizeIndianMobile(phone) || String(phone).trim() : '';
  const existing = await User.findOne({ email: normalizedEmail }).lean();
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
  }
  const user = await User.create({
    name: String(name).trim(),
    email: normalizedEmail,
    phone: normalizedPhone,
    passwordHash: hashPassword(password),
    role: 'staff',
    storeId: ownerStoreId,
  });
  return sanitizeUser(user);
}

export async function getProfile(userId) {
  const user = await User.findById(userId).lean();
  if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
  return sanitizeUser(user);
}
