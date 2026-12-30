import crypto from 'node:crypto';
import Product from '../models/Product.js';
import ApiError from '../utils/ApiError.js';

export async function getProductsByStore(
  storeId,
  { includeDeleted = false, onlyPublished = false, search = '', category = '', page, limit } = {}
) {
  const query = { storeId };
  if (!includeDeleted) query.isDeleted = { $ne: true };
  if (onlyPublished) query.isPublished = { $ne: false };
  if (category && category !== 'ALL') query.category = category;
  if (search && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { category: { $regex: escaped, $options: 'i' } },
    ];
  }

  const cursor = Product.find(query).sort({ updatedAt: -1 });
  if (limit) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit)));
    const safePage = Math.max(1, Number(page || 1));
    cursor.skip((safePage - 1) * safeLimit).limit(safeLimit);
    const [items, total] = await Promise.all([cursor.lean(), Product.countDocuments(query)]);
    return { items, total, page: safePage, limit: safeLimit };
  }
  return cursor.lean();
}

export async function getProductById(storeId, productId) {
  const product = await Product.findOne({ storeId, productId, isDeleted: { $ne: true } }).lean();
  if (!product) throw new ApiError(404, 'Product not found', 'NOT_FOUND');
  return product;
}

export async function upsertProduct(payload) {
  const storeId = payload.storeId;
  if (!storeId) throw new ApiError(400, 'storeId is required', 'VALIDATION_ERROR');

  const productId = (payload.productId && String(payload.productId).trim()) || `prod_${crypto.randomBytes(4).toString('hex')}`;
  const existing = await Product.findOne({ productId }).lean();
  if (existing && existing.storeId !== storeId) {
    throw new ApiError(409, 'productId already belongs to another store', 'CROSS_STORE_CONFLICT');
  }

  const doc = {
    productId,
    storeId,
    name: String(payload.name).trim(),
    brand: payload.brand ? String(payload.brand).trim() : '',
    netQuantity: payload.netQuantity ? String(payload.netQuantity).trim() : '',
    mfgDate: payload.mfgDate ? String(payload.mfgDate).trim() : '',
    barcode: payload.barcode ? String(payload.barcode).trim() : '',
    category: payload.category ? String(payload.category).trim() : 'Groceries',
    unit: payload.unit ? String(payload.unit).trim() : 'unit',
    price: Number(payload.price),
    stockQty: Math.max(0, Number(payload.stockQty ?? 0)),
    lowStockThreshold: Math.max(0, Number(payload.lowStockThreshold ?? 5)),
    expiryDate: payload.expiryDate ? String(payload.expiryDate).trim() : '',
    ocrConfidence: Number.isFinite(Number(payload.ocrConfidence))
      ? Math.max(0, Math.min(1, Number(payload.ocrConfidence)))
      : 0,
    expiryConfirmed: Boolean(payload.expiryConfirmed),
    rawScanText: payload.rawScanText ? String(payload.rawScanText) : '',
    imageUrl: payload.imageUrl ? String(payload.imageUrl).trim() : '',
    photoStorageKey: payload.photoStorageKey ? String(payload.photoStorageKey).trim() : '',
    isPublished: payload.isPublished !== undefined ? Boolean(payload.isPublished) : true,
    isDeleted: false,
  };

  return Product.findOneAndUpdate(
    { productId, storeId: doc.storeId },
    { $set: doc },
    { upsert: true, new: true, runValidators: true }
  ).lean();
}

export async function updateProduct(storeId, productId, updates) {
  const allowed = {};
  if (updates.name !== undefined) allowed.name = String(updates.name).trim();
  if (updates.brand !== undefined) allowed.brand = String(updates.brand).trim();
  if (updates.netQuantity !== undefined) allowed.netQuantity = String(updates.netQuantity).trim();
  if (updates.mfgDate !== undefined) allowed.mfgDate = String(updates.mfgDate).trim();
  if (updates.barcode !== undefined) allowed.barcode = String(updates.barcode).trim();
  if (updates.category !== undefined) allowed.category = String(updates.category).trim();
  if (updates.unit !== undefined) allowed.unit = String(updates.unit).trim();
  if (updates.price !== undefined) allowed.price = Number(updates.price);
  if (updates.stockQty !== undefined) allowed.stockQty = Math.max(0, Number(updates.stockQty));
  if (updates.lowStockThreshold !== undefined) allowed.lowStockThreshold = Math.max(0, Number(updates.lowStockThreshold));
  if (updates.expiryDate !== undefined) allowed.expiryDate = String(updates.expiryDate).trim();
  if (updates.ocrConfidence !== undefined) allowed.ocrConfidence = Math.max(0, Math.min(1, Number(updates.ocrConfidence)));
  if (updates.expiryConfirmed !== undefined) allowed.expiryConfirmed = Boolean(updates.expiryConfirmed);
  if (updates.imageUrl !== undefined) allowed.imageUrl = String(updates.imageUrl).trim();
  if (updates.photoStorageKey !== undefined) allowed.photoStorageKey = String(updates.photoStorageKey).trim();
  if (updates.isPublished !== undefined) allowed.isPublished = Boolean(updates.isPublished);

  const updated = await Product.findOneAndUpdate(
    { storeId, productId, isDeleted: { $ne: true } },
    { $set: allowed },
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw new ApiError(404, 'Product not found', 'NOT_FOUND');
  return updated;
}

export async function deleteProduct(storeId, productId) {
  const deleted = await Product.findOneAndUpdate(
    { storeId, productId, isDeleted: { $ne: true } },
    { $set: { isDeleted: true } },
    { new: true }
  ).lean();
  if (!deleted) throw new ApiError(404, 'Product not found', 'NOT_FOUND');
  return { deleted: true, productId };
}
