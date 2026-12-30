import mongoose from 'mongoose';

const udhaarPaymentSchema = new mongoose.Schema(
  {
    paymentId: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0.01 },
    method: { type: String, enum: ['UPI_ASSISTED', 'CASH'], default: 'UPI_ASSISTED' },
    upiRef: { type: String, default: '', trim: true },
    note: { type: String, default: '', trim: true },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const udhaarSchema = new mongoose.Schema(
  {
    udhaarId: { type: String, required: true, unique: true, index: true },
    storeId: { type: String, required: true, index: true },
    customerId: { type: String, required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    balanceAmount: { type: Number, default: null, min: 0 },
    payments: { type: [udhaarPaymentSchema], default: [] },
    daysOverdue: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date },
    note: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['PENDING', 'PARTIAL', 'SETTLED_ASSISTED_UPI', 'SETTLED_CASH'],
      default: 'PENDING',
    },
    upiRef: { type: String, default: '', trim: true },
    settledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

udhaarSchema.index({ storeId: 1, updatedAt: -1 });

export default mongoose.model('Udhaar', udhaarSchema);
