import app from './app.js';
import { env } from './config/environment.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { connectRedis, disconnectRedis } from './config/redis.js';
import { logger } from './utils/logger.js';

let server;
let isShuttingDown = false;

async function start() {
  await connectDatabase(env.mongoUri);
  await connectRedis(env.redisUrl);

  server = app.listen(env.port, () => {
    logger.info('server_listening', {
      port: env.port,
      nodeEnv: env.nodeEnv,
      enforceAuth: env.enforceAuth,
      redisConfigured: Boolean(env.redisUrl),
    });
  });
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info('server_shutdown_start', { signal });
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await Promise.all([disconnectDatabase().catch(() => {}), disconnectRedis().catch(() => {})]);
  logger.info('server_shutdown_complete', { signal });
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start().catch((err) => {
  logger.error('server_start_failed', {
    error: err.message,
    code: err.code || undefined,
    hint: err.hint || undefined,
  });
  process.exit(1);
});
