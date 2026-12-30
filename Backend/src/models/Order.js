import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: String, default: '' },
    name: { type: String, required: true, trim: true },
    qty: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    storeId: { type: String, required: true, index: true },
    customerId: { type: String, required: true, index: true },
    customerName: { type: String, default: '', trim: true },
    customerPhone: { type: String, default: '', trim: true },
    channel: {
      type: String,
      enum: ['POS', 'STOREFRONT'],
      default: 'POS',
    },
    idempotencyKey: { type: String, trim: true },
    items: { type: [orderItemSchema], default: [] },
    totalAmount: { type: Number, required: true, min: 0 },
    orderStatus: {
      type: String,
      enum: ['NEW', 'CONFIRMED', 'PACKED', 'COMPLETED', 'CANCELLED'],
      default: 'NEW',
    },
    paymentMode: {
      type: String,
      enum: ['UPI_ASSISTED', 'UDHAAR', 'CASH'],
      default: 'UPI_ASSISTED',
    },
    reconciliationStatus: {
      type: String,
      enum: ['CONFIRMED', 'PENDING_MANUAL', 'NOT_APPLICABLE'],
      default: 'PENDING_MANUAL',
    },
    upiRef: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    orderedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

orderSchema.index({ storeId: 1, orderedAt: -1 });
orderSchema.index({ storeId: 1, updatedAt: -1 });
orderSchema.index({ storeId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });

export default mongoose.model('Order', orderSchema);
