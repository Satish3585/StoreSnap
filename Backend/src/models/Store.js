import mongoose from 'mongoose';

const storeSchema = new mongoose.Schema(
  {
    storeId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    ownerName: { type: String, default: '', trim: true },
    ownerId: { type: String, default: '' },
    storeType: {
      type: String,
      enum: ['kirana', 'medical', 'general'],
      default: 'kirana',
    },
    gstin: { type: String, default: '', trim: true },
    location: { type: String, default: '', trim: true },
    whatsappNumber: { type: String, default: '', trim: true },
    upiId: { type: String, default: '', trim: true },
    openingHours: { type: String, default: '7:00 AM – 9:30 PM', trim: true },
    tagline: { type: String, default: 'Fresh daily essentials at neighbourhood prices', trim: true },
    logoUrl: { type: String, default: '', trim: true },
    logoStorageKey: { type: String, default: '', trim: true },
    defaultAttributionDays: { type: Number, default: 7, min: 1, max: 30 },
  },
  { timestamps: true }
);

export default mongoose.model('Store', storeSchema);
