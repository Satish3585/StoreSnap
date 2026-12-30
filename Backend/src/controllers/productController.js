import path from 'node:path';
import fs from 'node:fs/promises';
import * as productService from '../services/productService.js';
import { assertValidStoreId, ALLOWED_UPLOAD_EXTENSIONS } from '../middleware/validateMiddleware.js';
import { verifyAndPersistPackPhoto, RESOLVED_UPLOADS_DIR } from '../middleware/uploadMiddleware.js';
import { env } from '../config/environment.js';
import { toCsv } from '../utils/csv.js';
import ApiError from '../utils/ApiError.js';

const PHOTO_MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
};

function resolveStoreId(value, req) {
  return value ? assertValidStoreId(value) : req.scopedStoreId || env.defaultStoreId;
}

export const list = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    const result = await productService.getProductsByStore(storeId, {
      search: req.query.search || '',
      category: req.query.category || '',
      page: hasPaging ? req.query.page || 1 : undefined,
      limit: hasPaging ? req.query.limit || 50 : undefined,
    });

    if (hasPaging) {
      res.setHeader('X-Total-Count', String(result.total));
      res.setHeader('X-Page', String(result.page));
      res.setHeader('X-Limit', String(result.limit));
      return res.json(req.query.paginate === 'true' ? result : result.items);
    }
    return res.json(result);
  } catch (e) {
    return next(e);
  }
};

export const exportCsv = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const rows = await productService.getProductsByStore(storeId);
    const csv = toCsv(rows, [
      { key: 'productId', label: 'Product ID' },
      { key: 'name', label: 'Name' },
      { key: 'category', label: 'Category' },
      { key: 'unit', label: 'Unit' },
      { key: 'price', label: 'Price (INR)' },
      { key: 'stockQty', label: 'Stock Qty' },
      { key: 'lowStockThreshold', label: 'Low Stock Threshold' },
      { key: 'expiryDate', label: 'Expiry Date' },
      { key: 'expiryConfirmed', label: 'Expiry Confirmed' },
      { key: 'updatedAt', label: 'Updated At' },
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${storeId}-products.csv"`);
    res.send(csv);
  } catch (e) {
    next(e);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    res.json(await productService.getProductById(storeId, req.params.productId));
  } catch (e) {
    next(e);
  }
};

export const create = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId, req);
    res.status(201).json(await productService.upsertProduct({ ...req.body, storeId }));
  } catch (e) {
    next(e);
  }
};

export const update = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    res.json(await productService.updateProduct(storeId, req.params.productId, req.body));
  } catch (e) {
    next(e);
  }
};

export const remove = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    res.json(await productService.deleteProduct(storeId, req.params.productId));
  } catch (e) {
    next(e);
  }
};

export const uploadPhoto = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    if (!req.file) {
      throw new ApiError(400, 'Multipart file field "photo" is required', 'INVALID_UPLOAD');
    }
    const stored = await verifyAndPersistPackPhoto(req.file, storeId);

    // Optional external Vision OCR hook if owner configures OCR_API_URL + OCR_API_KEY
    let ocrText = '';
    if (env.ocrApiUrl && env.ocrApiKey) {
      try {
        const resp = await fetch(env.ocrApiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.ocrApiKey}`,
          },
          body: JSON.stringify({
            mimeType: stored.mimeType,
            imageBase64: req.file.buffer.toString('base64'),
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          ocrText = String(data.text || data.ocrText || '').trim();
        }
      } catch {
        // Leave ocrText empty; client Tesseract.js worker handles OCR locally.
      }
    }

    const imageUrl = `/api/products/photo/${encodeURIComponent(stored.storageKey.split('/')[0])}/${encodeURIComponent(stored.storageKey.split('/')[1])}`;
    res.status(201).json({
      ...stored,
      imageUrl,
      ocrText,
      ocrSource: ocrText ? 'server_vision_api' : 'client_tesseract_required',
    });
  } catch (e) {
    next(e);
  }
};

export const getPhoto = async (req, res, next) => {
  try {
    const safeStore = assertValidStoreId(req.params.storeId, { required: true });
    const filename = String(req.params.filename || '').trim();
    if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      throw new ApiError(400, 'Invalid photo filename', 'INVALID_PATH');
    }
    const ext = path.extname(filename).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      throw new ApiError(400, 'Unsupported photo extension', 'INVALID_PATH');
    }
    const resolvedBase = path.resolve(RESOLVED_UPLOADS_DIR);
    const fullPath = path.resolve(resolvedBase, safeStore, filename);
    if (!fullPath.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new ApiError(400, 'Invalid photo path', 'INVALID_PATH');
    }
    const data = await fs.readFile(fullPath).catch(() => null);
    if (!data) {
      throw new ApiError(404, 'Product photo not found', 'NOT_FOUND');
    }
    res.setHeader('Content-Type', PHOTO_MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(data);
  } catch (e) {
    return next(e);
  }
};
