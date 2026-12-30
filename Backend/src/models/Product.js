import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true, unique: true, index: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    brand: { type: String, default: '', trim: true },
    netQuantity: { type: String, default: '', trim: true },
    mfgDate: { type: String, default: '', trim: true },
    barcode: { type: String, default: '', trim: true },
    category: { type: String, default: 'Groceries', trim: true },
    unit: { type: String, default: 'unit', trim: true },
    price: { type: Number, required: true, min: 0 },
    stockQty: { type: Number, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 5, min: 0 },
    expiryDate: { type: String, default: '' },
    ocrConfidence: { type: Number, default: 0, min: 0, max: 1 },
    expiryConfirmed: { type: Boolean, default: false },
    rawScanText: { type: String, default: '' },
    imageUrl: { type: String, default: '', trim: true },
    photoStorageKey: { type: String, default: '', trim: true },
    isPublished: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

productSchema.index({ storeId: 1, updatedAt: -1 });
productSchema.index({ storeId: 1, isPublished: 1, isDeleted: 1 });

export default mongoose.model('Product', productSchema);
