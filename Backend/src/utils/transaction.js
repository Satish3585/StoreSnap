import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';

/**
 * Runs `fn(session)` inside a MongoDB replica-set transaction when supported.
 * If the connected server is a standalone instance (e.g., local non-RS dev),
 * surfaces a clear error when `requireTransaction` is true, or falls back cleanly
 * to non-transactional execution when `requireTransaction` is false.
 */
export async function withTransaction(fn, { requireTransaction = false } = {}) {
  const isConnected = mongoose.connection?.readyState === 1;
  if (!isConnected) {
    return fn(null);
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    const msg = String(err?.message || '');
    const isNoReplicaSet =
      err?.code === 20 ||
      msg.includes('Transaction numbers are only allowed on a replica set member') ||
      msg.includes('replica set') ||
      msg.includes('does not support retryable writes');

    if (isNoReplicaSet && !requireTransaction) {
      logger.warn('tx_fallback_standalone', { reason: msg });
      return fn(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}
