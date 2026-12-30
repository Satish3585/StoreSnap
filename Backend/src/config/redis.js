import { createClient } from 'redis';
import { env } from './environment.js';
import { logger } from '../utils/logger.js';

let redisClient = null;
let connectPromise = null;

export async function connectRedis(url = env.redisUrl) {
  if (!url) return null;
  if (redisClient?.isOpen) return redisClient;
  if (connectPromise) return connectPromise;

  const client = createClient({
    url,
    socket: {
      reconnectStrategy: (retries) => (retries > 5 ? false : Math.min(retries * 200, 2000)),
    },
  });

  client.on('error', (err) => {
    logger.warn('redis_error', { error: err.message });
  });

  connectPromise = client
    .connect()
    .then(() => {
      redisClient = client;
      logger.info('redis_connected');
      return client;
    })
    .catch((err) => {
      logger.warn('redis_connect_failed', { error: err.message });
      redisClient = null;
      return null;
    })
    .finally(() => {
      connectPromise = null;
    });

  return connectPromise;
}

export function getRedisClient() {
  return redisClient?.isOpen ? redisClient : null;
}

export async function disconnectRedis() {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
}
