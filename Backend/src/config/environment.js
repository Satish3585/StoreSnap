import dotenv from 'dotenv';

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

const rawJwtSecret = process.env.JWT_SECRET || '';
const rawRefreshSecret = process.env.JWT_REFRESH_SECRET || '';

const WEAK_SECRETS = new Set([
  '',
  'dev_secret_change_me',
  'change_this_secret_in_production',
  'secret',
  'test',
]);

if (isProd) {
  if (WEAK_SECRETS.has(rawJwtSecret) || rawJwtSecret.length < 32) {
    throw new Error(
      'FATAL: JWT_SECRET must be set to a strong secret (minimum 32 characters) in production.'
    );
  }
  if (WEAK_SECRETS.has(rawRefreshSecret) || rawRefreshSecret.length < 32) {
    throw new Error(
      'FATAL: JWT_REFRESH_SECRET must be set to a strong secret (minimum 32 characters) in production.'
    );
  }
}

const rawCors = process.env.CORS_ORIGIN || (isProd ? '' : 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174,http://127.0.0.1:4173');
const corsOrigins = rawCors
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (isProd && (corsOrigins.length === 0 || corsOrigins.includes('*'))) {
  throw new Error('FATAL: CORS_ORIGIN must specify an explicit allow-list in production.');
}

const rawMongoUri = (process.env.MONGO_URI || '').trim();
if (isProd && !rawMongoUri) {
  throw new Error('FATAL: MONGO_URI must be set in production.');
}

export const env = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT || 5000),
  mongoUri: rawMongoUri || 'mongodb://127.0.0.1:27017/storesnap?replicaSet=rs0',
  redisUrl: process.env.REDIS_URL || '',
  jwtSecret: rawJwtSecret || 'dev_access_secret_min_32_chars_change_in_prod',
  jwtRefreshSecret: rawRefreshSecret || 'dev_refresh_secret_min_32_chars_change_in_prod',
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7),
  bcryptCost: Math.max(12, Number(process.env.BCRYPT_COST || 12)),
  corsOrigin: corsOrigins,
  defaultStoreId: process.env.DEFAULT_STORE_ID || 'default_store',
  enforceAuth: process.env.ENFORCE_AUTH !== undefined ? process.env.ENFORCE_AUTH === 'true' : isProd,
  requireTransactions: process.env.REQUIRE_TRANSACTIONS === 'true' || isProd,
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),
  uploadsDir: process.env.UPLOADS_DIR || '',
  paymentGatewayProvider: process.env.PAYMENT_GATEWAY_PROVIDER || 'assisted_upi',
  paymentWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || '',
  ocrApiUrl: process.env.OCR_API_URL || '',
  ocrApiKey: process.env.OCR_API_KEY || '',
  s3Bucket: process.env.S3_BUCKET || '',
  s3Region: process.env.S3_REGION || '',
  cookieSecure: process.env.COOKIE_SECURE !== undefined ? process.env.COOKIE_SECURE === 'true' : isProd,
  cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 180),
};
