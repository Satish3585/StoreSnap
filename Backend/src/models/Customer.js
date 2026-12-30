import mongoose from 'mongoose';

const nudgeSchema = new mongoose.Schema(
  {
    nudgeId: { type: String, required: true },
    storeId: { type: String, required: true },
    customerId: { type: String, required: true },
    channel: { type: String, enum: ['WHATSAPP', 'SMS', 'IN_PERSON'], default: 'WHATSAPP' },
    offerAmount: { type: Number, default: 0, min: 0 },
    message: { type: String, default: '' },
    waUrl: { type: String, default: '' },
    sentAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const customerSchema = new mongoose.Schema(
  {
    customerId: { type: String, required: true, unique: true, index: true },
    storeId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    usualItem: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    isArchived: { type: Boolean, default: false },
    nudges: { type: [nudgeSchema], default: [] },
  },
  { timestamps: true }
);

customerSchema.index({ storeId: 1, updatedAt: -1 });

export default mongoose.model('Customer', customerSchema);
