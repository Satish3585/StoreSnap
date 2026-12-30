import path from 'node:path';
import ApiError from '../utils/ApiError.js';
import { env } from '../config/environment.js';

export const STORE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);
export const ALLOWED_UPLOAD_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic']);

export function validate(validatorFn) {
  return (req, _res, next) => {
    const errorMessage = validatorFn(req.body);
    if (errorMessage) return next(new ApiError(400, errorMessage, 'VALIDATION_ERROR'));
    return next();
  };
}

export function isValidStoreId(value) {
  return typeof value === 'string' && STORE_ID_RE.test(value.trim());
}

export function assertValidStoreId(value, { required = true } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');
    return '';
  }
  const cleaned = String(value).trim();
  if (!STORE_ID_RE.test(cleaned)) {
    throw new ApiError(
      400,
      'storeId must be 3-64 characters using letters, digits, underscores, or hyphens',
      'VALIDATION_ERROR'
    );
  }
  return cleaned;
}

/**
 * Validates metadata for pack-photo uploads targeting Backend/uploads/.
 * Rejects disallowed MIME types (including SVG/HTML), mismatched extensions,
 * path traversal filenames, and oversized payloads.
 */
export function validateUploadMetadata(
  { filename = '', mimeType = '', sizeBytes = 0 } = {},
  { uploadsDir = path.resolve(process.cwd(), 'uploads'), maxBytes = env.maxUploadBytes } = {}
) {
  const safeName = String(filename || '').trim();
  if (!safeName) return 'filename is required';
  if (safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
    return 'filename must not contain path separators or traversal segments';
  }
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return `Unsupported file extension "${ext || 'none'}". Allowed: .jpg, .jpeg, .png, .webp, .heic`;
  }
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return `Unsupported MIME type "${normalizedMime || 'none'}". Only JPEG, PNG, WebP, or HEIC images are allowed`;
  }
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return 'sizeBytes must be a positive number';
  }
  if (size > maxBytes) {
    return `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB`;
  }

  const resolvedBase = path.resolve(uploadsDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  if (!resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) {
    return 'Resolved upload path escapes uploads directory';
  }
  return null;
}

export function validateUploadRequest(req, _res, next) {
  const file = req.file || req.body?.upload;
  if (!file) return next();
  const errorMessage = validateUploadMetadata({
    filename: file.originalname || file.filename,
    mimeType: file.mimetype || file.mimeType,
    sizeBytes: file.size ?? file.sizeBytes,
  });
  if (errorMessage) return next(new ApiError(400, errorMessage, 'INVALID_UPLOAD'));
  return next();
}
