import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/environment.js';
import { getDatabaseState } from './config/database.js';
import { simpleRateLimit } from './middleware/rateLimitMiddleware.js';
import { optionalAuth, tenantGuard } from './middleware/authMiddleware.js';
import { notFoundHandler, errorHandler } from './middleware/errorMiddleware.js';
import { requestLoggerMiddleware } from './utils/logger.js';
import { isPaymentGatewayConfigured } from './utils/payments.js';
import ApiError from './utils/ApiError.js';
import authRoutes from './routes/authRoutes.js';
import productRoutes from './routes/productRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import udhaarRoutes from './routes/udhaarRoutes.js';
import expiryRoutes from './routes/expiryRoutes.js';
import storeRoutes from './routes/storeRoutes.js';
import syncRoutes from './routes/syncRoutes.js';
import repeatPurchaseRoutes from './routes/repeatPurchaseRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import * as storeController from './controllers/storeController.js';
import * as productController from './controllers/productController.js';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

const allowedOrigins = new Set(env.corsOrigin);
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (allowedOrigins.has('*') || allowedOrigins.has(origin)) return cb(null, true);
      return cb(new ApiError(403, 'Origin not permitted by CORS policy', 'CORS_DENIED'));
    },
    credentials: true,
    exposedHeaders: ['X-Total-Count', 'X-Page', 'X-Limit', 'X-Request-Id'],
  })
);

app.use(cookieParser());
app.use(
  express.json({
    limit: '1mb',
    verify(req, _res, buf) {
      if (req.originalUrl?.startsWith('/api/payments/webhook')) {
        req.rawBody = buf;
      }
    },
  })
);
app.use(requestLoggerMiddleware);
app.use(simpleRateLimit());
app.use(optionalAuth);

app.get('/api/health', (_req, res) =>
  res.json({
    ok: true,
    service: 'storesnap-backend',
    version: '2.0.0',
    database: getDatabaseState(),
    paymentMode: isPaymentGatewayConfigured()
      ? 'gateway_webhook_hmac'
      : 'Assisted UPI reconciliation',
    enforceAuth: env.enforceAuth,
    transactionsRequired: env.requireTransactions,
  })
);

const guard = tenantGuard();
const publicOrderLimiter = simpleRateLimit({ windowMs: 15 * 60 * 1000, max: 40, keyPrefix: 'rl_pubord' });

app.use('/api/auth', authRoutes);
// Public read-only storefront + checkout + authorized order tracking + photo serving (strictly sanitized)
app.get('/api/store/public/:storeId', storeController.getPublicStore);
app.post('/api/store/public/:storeId/orders', publicOrderLimiter, storeController.createPublicOrder);
app.get('/api/store/public/:storeId/orders/:orderId', publicOrderLimiter, storeController.trackPublicOrder);
app.get('/api/store/logo/:storeId/:filename', storeController.getLogo);
app.get('/api/products/photo/:storeId/:filename', productController.getPhoto);

app.use('/api/products', guard, productRoutes);
app.use('/api/customers', guard, customerRoutes);
app.use('/api/orders', guard, orderRoutes);
app.use('/api/udhaar', guard, udhaarRoutes);
app.use('/api/expiry', guard, expiryRoutes);
app.use('/api/store', guard, storeRoutes);
app.use('/api/sync', guard, syncRoutes);
app.use('/api/repeat-purchase', guard, repeatPurchaseRoutes);
app.use('/api/payments', paymentRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
