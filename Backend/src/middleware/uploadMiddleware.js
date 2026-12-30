import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { env } from '../config/environment.js';
import { sniffImageMagicBytes } from '../utils/magicBytes.js';
import { validateUploadMetadata } from './validateMiddleware.js';
import ApiError from '../utils/ApiError.js';

export const RESOLVED_UPLOADS_DIR = env.uploadsDir
  ? path.resolve(env.uploadsDir)
  : path.resolve(process.cwd(), 'uploads');

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.maxUploadBytes,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const err = validateUploadMetadata({
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: 1, // actual size checked by multer limits
    });
    if (err) {
      return cb(new ApiError(400, err, 'INVALID_UPLOAD'));
    }
    return cb(null, true);
  },
});

export const uploadPackPhotoMiddleware = memoryUpload.single('photo');

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.min(env.maxUploadBytes, 2 * 1024 * 1024),
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const err = validateUploadMetadata(
      {
        filename: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: 1,
      },
      { maxBytes: Math.min(env.maxUploadBytes, 2 * 1024 * 1024) }
    );
    if (err) return cb(new ApiError(400, err, 'INVALID_UPLOAD'));
    return cb(null, true);
  },
});

export const uploadStoreLogoMiddleware = logoUpload.single('logo');

export async function verifyAndPersistPackPhoto(file, storeId = 'default_store') {
  if (!file || !file.buffer) {
    throw new ApiError(400, 'photo file field is required', 'INVALID_UPLOAD');
  }

  const metaError = validateUploadMetadata({
    filename: file.originalname,
    mimeType: file.mimetype,
    sizeBytes: file.size ?? file.buffer.length,
  });
  if (metaError) {
    throw new ApiError(400, metaError, 'INVALID_UPLOAD');
  }

  const detected = sniffImageMagicBytes(file.buffer);
  if (!detected) {
    throw new ApiError(
      400,
      'File contents do not match a valid JPEG, PNG, WebP, or HEIC image',
      'INVALID_MAGIC_BYTES'
    );
  }

  const safeStore = String(storeId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const storageKey = `${safeStore}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${detected.ext}`;
  const targetDir = path.resolve(RESOLVED_UPLOADS_DIR, safeStore);
  const fullPath = path.resolve(targetDir, storageKey);

  if (!fullPath.startsWith(`${path.resolve(RESOLVED_UPLOADS_DIR)}${path.sep}`)) {
    throw new ApiError(400, 'Resolved storage key escapes uploads directory', 'INVALID_UPLOAD');
  }

  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(fullPath, file.buffer, { flag: 'wx' });

  return {
    storageKey: `${safeStore}/${storageKey}`,
    mimeType: detected.mimeType,
    sizeBytes: file.buffer.length,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
  };
}
