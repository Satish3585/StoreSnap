import mongoose from 'mongoose';

const syncOperationSchema = new mongoose.Schema(
  {
    client_op_id: { type: String, required: true, unique: true, index: true },
    storeId: { type: String, required: true, index: true },
    entity: { type: String, required: true },
    action: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    clientTs: { type: Date, required: true },
    status: { type: String, enum: ['APPLIED', 'CONFLICT'], default: 'APPLIED' },
    errorMessage: { type: String, default: '' },
  },
  { timestamps: true }
);

syncOperationSchema.index({ storeId: 1, createdAt: -1 });

export default mongoose.model('SyncOperation', syncOperationSchema);
