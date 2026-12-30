import { logger } from '../utils/logger.js';

export function notFoundHandler(req, _res, next) {
  const err = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  err.statusCode = 404;
  err.code = 'NOT_FOUND';
  next(err);
}

export function errorHandler(err, _req, res, _next) {
  let status = err.statusCode || 500;
  let code = err.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  let message = err.message || 'Unexpected error';

  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON request body';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request payload exceeds allowed size limit';
  } else if (err.code === 11000) {
    status = 409;
    code = 'DUPLICATE_KEY';
    const fields = Object.keys(err.keyValue || {}).join(', ') || 'record';
    message = `Duplicate value for ${fields}`;
  } else if (err.name === 'ValidationError') {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = Object.values(err.errors || {}).map((e) => e.message).join('; ') || message;
  } else if (err.name === 'CastError') {
    status = 400;
    code = 'INVALID_INPUT';
    message = `Invalid value for ${err.path || 'field'}`;
  }

  logger.error(`[${status}] ${code}: ${message}`);
  res.status(status).json({ error: code, message });
}
