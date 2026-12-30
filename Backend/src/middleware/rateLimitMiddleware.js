import { getRedisClient } from '../config/redis.js';
import { env } from '../config/environment.js';

const stores = new Set();

export function resetAllRateLimiters() {
  for (const map of stores) {
    map.clear();
  }
}

export function simpleRateLimit({
  windowMs = env.rateLimitWindowMs,
  max = env.rateLimitMax,
  maxKeys = 5000,
  keyPrefix = 'rl',
  redisClientProvider = getRedisClient,
} = {}) {
  const hits = new Map();
  stores.add(hits);

  return async (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'global';
    const now = Date.now();

    // Distributed Redis fixed-window limiter when connected
    const redis = redisClientProvider ? redisClientProvider() : null;
    if (redis) {
      try {
        const bucket = Math.floor(now / windowMs);
        const rKey = `${keyPrefix}:${bucket}:${ip}`;
        const count = await redis.incr(rKey);
        if (count === 1) {
          await redis.pExpire(rKey, windowMs);
        }
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - count)));
        res.setHeader('X-RateLimit-Store', 'redis');
        if (count > max) {
          const retryAfterSec = Math.max(1, Math.ceil(((bucket + 1) * windowMs - now) / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          return res.status(429).json({
            error: 'TOO_MANY_REQUESTS',
            message: 'Too many requests. Please slow down and try again.',
          });
        }
        return next();
      } catch {
        // Fall through to bounded in-memory limiter if Redis hiccups transiently
      }
    }

    let entry = hits.get(ip);
    if (!entry || now - entry.start > windowMs) {
      entry = { count: 0, start: now };
    } else {
      hits.delete(ip);
    }

    entry.count += 1;
    hits.set(ip, entry);

    if (hits.size > maxKeys) {
      for (const [k, v] of hits.entries()) {
        if (now - v.start > windowMs) hits.delete(k);
        if (hits.size <= maxKeys) break;
      }
      while (hits.size > maxKeys) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey === undefined) break;
        hits.delete(oldestKey);
      }
    }

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    res.setHeader('X-RateLimit-Store', 'memory');

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.start + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Please slow down and try again.',
      });
    }
    return next();
  };
}
