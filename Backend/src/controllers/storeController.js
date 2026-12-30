import path from 'node:path';
import fs from 'node:fs/promises';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import ApiError from '../utils/ApiError.js';
import { assertValidStoreId, ALLOWED_UPLOAD_EXTENSIONS } from '../middleware/validateMiddleware.js';
import { verifyAndPersistPackPhoto, RESOLVED_UPLOADS_DIR } from '../middleware/uploadMiddleware.js';
import { createPublicStorefrontOrder, getPublicOrderStatus } from '../services/orderService.js';
import { isPaymentGatewayConfigured } from '../utils/payments.js';
import { env } from '../config/environment.js';

const UPI_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
const ALLOWED_STORE_TYPES = new Set(['kirana', 'medical', 'general']);
const GSTIN_RE = /^[0-9A-Z]{15}$/;
const LOGO_MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
};

function isSafeLogoUrl(value) {
  const s = String(value || '').trim();
  if (!s) return true;
  if (s.startsWith('/api/store/logo/') || s.startsWith('/api/products/photo/')) {
    return !s.includes('..');
  }
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveStoreId(value, req) {
  return value ? assertValidStoreId(value) : req.scopedStoreId || env.defaultStoreId;
}

export const getStore = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const store = await Store.findOne({ storeId }).lean();
    res.json(
      store || {
        storeId,
        name: '',
        ownerName: '',
        storeType: 'kirana',
        gstin: '',
        location: '',
        whatsappNumber: '',
        upiId: '',
        openingHours: '',
        tagline: '',
        logoUrl: '',
        logoStorageKey: '',
        defaultAttributionDays: 7,
      }
    );
  } catch (e) {
    next(e);
  }
};

export const updateStore = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    const allowed = {};

    for (const field of ['name', 'ownerName', 'location', 'whatsappNumber', 'upiId', 'openingHours', 'tagline']) {
      if (req.body?.[field] !== undefined) allowed[field] = String(req.body[field]).trim();
    }
    if (req.body?.storeType !== undefined) {
      const storeType = String(req.body.storeType).trim().toLowerCase();
      if (!ALLOWED_STORE_TYPES.has(storeType)) {
        throw new ApiError(400, 'storeType must be kirana, medical, or general', 'VALIDATION_ERROR');
      }
      allowed.storeType = storeType;
    }
    if (req.body?.gstin !== undefined) {
      const gstin = String(req.body.gstin).trim().toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) {
        throw new ApiError(400, 'GSTIN must be a 15-character alphanumeric identifier', 'VALIDATION_ERROR');
      }
      allowed.gstin = gstin;
    }
    if (allowed.name !== undefined && !allowed.name) {
      throw new ApiError(400, 'Store name cannot be empty', 'VALIDATION_ERROR');
    }
    if (allowed.upiId && !UPI_RE.test(allowed.upiId)) {
      throw new ApiError(400, 'Invalid UPI ID format (expected handle@bank)', 'VALIDATION_ERROR');
    }
    if (req.body?.logoUrl !== undefined) {
      const logoUrl = String(req.body.logoUrl).trim();
      if (!isSafeLogoUrl(logoUrl)) {
        throw new ApiError(400, 'logoUrl must be an http(s) URL or valid store logo path', 'VALIDATION_ERROR');
      }
      allowed.logoUrl = logoUrl;
      if (!logoUrl) allowed.logoStorageKey = '';
    }
    if (req.body?.logoStorageKey !== undefined) {
      const key = String(req.body.logoStorageKey).trim();
      if (key.includes('..')) {
        throw new ApiError(400, 'Invalid logoStorageKey', 'VALIDATION_ERROR');
      }
      allowed.logoStorageKey = key;
    }
    if (req.body?.defaultAttributionDays !== undefined) {
      const days = Number(req.body.defaultAttributionDays);
      if (!Number.isFinite(days) || days < 1 || days > 30) {
        throw new ApiError(400, 'defaultAttributionDays must be between 1 and 30', 'VALIDATION_ERROR');
      }
      allowed.defaultAttributionDays = days;
    }

    const updated = await Store.findOneAndUpdate(
      { storeId },
      { $set: { storeId, ...allowed } },
      { upsert: true, new: true, runValidators: true }
    ).lean();
    res.json(updated);
  } catch (e) {
    next(e);
  }
};

/**
 * Sanitized read-only public storefront payload.
 * Excludes private ownerId, gstin, internal notes, customers, and udhaar records.
 */
export function sanitizePublicStore(storeDoc, storeId) {
  return {
    storeId,
    name: storeDoc?.name || storeId,
    storeType: storeDoc?.storeType || 'kirana',
    location: storeDoc?.location || '',
    openingHours: storeDoc?.openingHours || '',
    tagline: storeDoc?.tagline || '',
    logoUrl: storeDoc?.logoUrl || '',
    whatsappNumber: storeDoc?.whatsappNumber || '',
    upiId: storeDoc?.upiId || '',
    paymentMode: isPaymentGatewayConfigured()
      ? 'gateway_webhook_hmac'
      : 'Assisted UPI reconciliation',
  };
}

export function sanitizePublicProduct(productDoc) {
  return {
    productId: productDoc.productId,
    name: productDoc.name,
    category: productDoc.category || 'Groceries',
    unit: productDoc.unit || 'unit',
    price: Number(productDoc.price || 0),
    stockQty: Math.max(0, Number(productDoc.stockQty || 0)),
    expiryDate: productDoc.expiryDate || '',
    imageUrl: productDoc.imageUrl || '',
    inStock: Number(productDoc.stockQty || 0) > 0,
  };
}

export const getPublicStore = async (req, res, next) => {
  try {
    const storeId = assertValidStoreId(req.params.storeId, { required: true });
    const [store, products] = await Promise.all([
      Store.findOne({ storeId }).lean(),
      Product.find({ storeId, isDeleted: { $ne: true }, isPublished: { $ne: false } })
        .sort({ name: 1 })
        .lean(),
    ]);

    if (!store && products.length === 0) {
      throw new ApiError(404, 'Storefront not found', 'NOT_FOUND');
    }

    res.json({
      store: sanitizePublicStore(store, storeId),
      products: products.map(sanitizePublicProduct),
    });
  } catch (e) {
    next(e);
  }
};

export const uploadLogo = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    if (!req.file) {
      throw new ApiError(400, 'Multipart file field "logo" is required', 'INVALID_UPLOAD');
    }
    const maxLogoBytes = Math.min(env.maxUploadBytes, 2 * 1024 * 1024);
    if ((req.file.size ?? req.file.buffer?.length ?? 0) > maxLogoBytes) {
      throw new ApiError(400, 'Shop logo must be 2 MB or smaller', 'INVALID_UPLOAD');
    }
    const stored = await verifyAndPersistPackPhoto(req.file, storeId);
    const [folder, fname] = stored.storageKey.split('/');
    const logoUrl = `/api/store/logo/${encodeURIComponent(folder)}/${encodeURIComponent(fname)}`;

    const updated = await Store.findOneAndUpdate(
      { storeId },
      { $set: { storeId, logoUrl, logoStorageKey: stored.storageKey } },
      { upsert: true, new: true }
    ).lean();

    res.status(201).json({
      storeId,
      logoUrl,
      storageKey: stored.storageKey,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      store: updated,
    });
  } catch (e) {
    next(e);
  }
};

export const getLogo = async (req, res, next) => {
  try {
    const safeStore = assertValidStoreId(req.params.storeId, { required: true });
    const filename = String(req.params.filename || '').trim();
    if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      throw new ApiError(400, 'Invalid logo filename', 'INVALID_PATH');
    }
    const ext = path.extname(filename).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      throw new ApiError(400, 'Unsupported logo extension', 'INVALID_PATH');
    }
    const resolvedBase = path.resolve(RESOLVED_UPLOADS_DIR);
    const fullPath = path.resolve(resolvedBase, safeStore, filename);
    if (!fullPath.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new ApiError(400, 'Invalid logo path', 'INVALID_PATH');
    }
    const data = await fs.readFile(fullPath).catch(() => null);
    if (!data) {
      throw new ApiError(404, 'Shop logo not found', 'NOT_FOUND');
    }
    res.setHeader('Content-Type', LOGO_MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(data);
  } catch (e) {
    return next(e);
  }
};

export const createPublicOrder = async (req, res, next) => {
  try {
    const storeId = assertValidStoreId(req.params.storeId, { required: true });
    const result = await createPublicStorefrontOrder(storeId, req.body);
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (e) {
    next(e);
  }
};

export const trackPublicOrder = async (req, res, next) => {
  try {
    const storeId = assertValidStoreId(req.params.storeId, { required: true });
    const result = await getPublicOrderStatus(storeId, req.params.orderId, req.query.phone);
    res.json(result);
  } catch (e) {
    next(e);
  }
};
