import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';

const PLACEHOLDER_RE = /YOUR_CLUSTER|CLUSTER0\.XXXXX|YOUR_USERNAME|YOUR_USER|YOUR_PASSWORD|<db_password>|<password>|<username>/i;
const MONGO_SCHEME_RE = /^mongodb(\+srv)?:\/\//i;
const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

let connectPromise = null;
let listenersAttached = false;

export function redactMongoUri(value = '') {
  return String(value).replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://<REDACTED>@');
}

export function validateMongoUri(rawUri) {
  const uri = typeof rawUri === 'string' ? rawUri.trim() : '';
  if (!uri) {
    return 'MONGO_URI is missing or empty. Set MONGO_URI in Backend/.env.';
  }
  if (!MONGO_SCHEME_RE.test(uri)) {
    return 'MONGO_URI must start with "mongodb://" or "mongodb+srv://".';
  }
  if (PLACEHOLDER_RE.test(uri)) {
    return 'MONGO_URI still contains placeholder values (such as YOUR_CLUSTER, username, or password). Replace them in Backend/.env with your real MongoDB Atlas or local connection string.';
  }

  const withoutScheme = uri.replace(MONGO_SCHEME_RE, '');
  const atIndex = withoutScheme.lastIndexOf('@');
  const authPart = atIndex >= 0 ? withoutScheme.slice(0, atIndex) : '';
  const hostAndRest = atIndex >= 0 ? withoutScheme.slice(atIndex + 1) : withoutScheme;
  const hostPart = hostAndRest.split(/[/?]/)[0].trim();

  if (!hostPart) {
    return 'MONGO_URI is missing a database hostname.';
  }

  if (authPart) {
    const colonIndex = authPart.indexOf(':');
    const password = colonIndex >= 0 ? authPart.slice(colonIndex + 1) : '';
    if (authPart.includes('@') || /[@:/?#[\]]/.test(password)) {
      return 'MONGO_URI credentials contain unencoded special characters (e.g., @, :, /, ?, #, [, ]). URL-encode the password using encodeURIComponent().';
    }
  }

  return null;
}

export function describeMongoConnectionError(err) {
  const msg = redactMongoUri(err?.message || 'Unknown MongoDB error');
  const code = err?.code;

  if (code === 18 || /authentication failed|bad auth/i.test(msg)) {
    return 'Authentication failed. Verify the MongoDB username, password (URL-encoded if it contains special characters), and authSource.';
  }
  if (/querySrv|ENOTFOUND|EAI_AGAIN/i.test(msg) || code === 'ENOTFOUND' || code === 'ETIMEOUT') {
    return 'DNS/SRV lookup failed for the MongoDB hostname. Verify the cluster hostname, internet connection, DNS settings, or firewall/VPN.';
  }
  if (/ECONNREFUSED/i.test(msg) || code === 'ECONNREFUSED') {
    return 'Connection refused by MongoDB host. Ensure the local MongoDB service (mongod) is running on the configured host/port.';
  }
  if (/Server selection timed out|timed out/i.test(msg)) {
    return 'Server selection timed out. Check MongoDB Atlas Network Access IP allowlist, cluster status (not paused), firewall/VPN blocking port 27017, or cluster hostname.';
  }
  if (/TLS|SSL|certificate/i.test(msg)) {
    return 'TLS/SSL handshake with MongoDB failed. Check system clock, corporate proxy/antivirus SSL inspection, and MongoDB Atlas TLS settings.';
  }
  return 'Unable to connect to MongoDB. Verify MONGO_URI and network reachability.';
}

export function getDatabaseState() {
  return READY_STATE_LABELS[mongoose.connection?.readyState] || 'disconnected';
}

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    logger.info('mongodb_connected', {
      host: mongoose.connection.host,
      database: mongoose.connection.name,
      readyState: mongoose.connection.readyState,
    });
  });

  mongoose.connection.on('reconnected', () => {
    logger.info('mongodb_reconnected', {
      host: mongoose.connection.host,
      database: mongoose.connection.name,
    });
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('mongodb_disconnected');
  });

  mongoose.connection.on('error', (err) => {
    logger.error('mongodb_runtime_error', {
      error: redactMongoUri(err?.message || 'Unknown error'),
    });
  });
}

export async function connectDatabase(uri, options = {}) {
  const cleanedUri = typeof uri === 'string' ? uri.trim() : '';
  const validationError = validateMongoUri(cleanedUri);
  if (validationError) {
    const err = new Error(validationError);
    err.code = 'INVALID_MONGO_URI';
    throw err;
  }

  mongoose.set('strictQuery', true);
  attachConnectionListeners();

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (connectPromise) {
    return connectPromise;
  }

  const connectOptions = {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    heartbeatFrequencyMS: 10000,
    maxPoolSize: 10,
    ...options,
  };

  connectPromise = mongoose
    .connect(cleanedUri, connectOptions)
    .then(() => mongoose.connection)
    .catch((err) => {
      const safeErr = new Error(redactMongoUri(err?.message || 'MongoDB connection failed'));
      safeErr.name = err?.name || 'MongoConnectionError';
      safeErr.code = err?.code;
      safeErr.hint = describeMongoConnectionError(err);
      throw safeErr;
    })
    .finally(() => {
      connectPromise = null;
    });

  return connectPromise;
}

export async function disconnectDatabase() {
  if (connectPromise) {
    await connectPromise.catch(() => {});
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
