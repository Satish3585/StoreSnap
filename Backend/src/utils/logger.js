import crypto from 'node:crypto';

const REDACT_KEYS = /password|passwordHash|token|authorization|cookie|secret|apiKey|upiRef|phone|email/i;

function redactValue(value, key = '') {
  if (value === null || value === undefined) return value;
  if (key && REDACT_KEYS.test(key)) {
    if (typeof value === 'string' && key.toLowerCase() === 'email' && value.includes('@')) {
      const [local, domain] = value.split('@');
      return `${local.slice(0, 2)}***@${domain}`;
    }
    if (typeof value === 'string' && key.toLowerCase() === 'phone' && value.length >= 6) {
      return `***${value.slice(-4)}`;
    }
    return '[REDACTED]';
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactValue(v, k);
    }
    return out;
  }
  return value;
}

function writeLog(level, message, meta) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: typeof message === 'string' ? message : String(message),
    service: 'storesnap-backend',
  };
  if (meta && typeof meta === 'object') {
    Object.assign(entry, redactValue(meta));
  }
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (msg, meta) => writeLog('info', msg, meta),
  warn: (msg, meta) => writeLog('warn', msg, meta),
  error: (msg, meta) => writeLog('error', msg, meta),
  redact: redactValue,
};

export function requestLoggerMiddleware(req, res, next) {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incomingId)
      ? incomingId
      : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    if (process.env.NODE_ENV === 'test') return;
    logger.info('http_request', {
      requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0] || req.path,
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
      storeId: req.scopedStoreId || req.user?.storeId || undefined,
      role: req.user?.role || undefined,
    });
  });
  next();
}
