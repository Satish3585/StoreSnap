import { pushOperations, pullChanges } from '../services/syncService.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import ApiError from '../utils/ApiError.js';

const MAX_SYNC_BATCH = 500;

export const push = async (req, res, next) => {
  try {
    const storeId = assertValidStoreId(req.body?.storeId, { required: true });

    if (!Array.isArray(req.body?.ops)) {
      throw new ApiError(400, 'ops must be an array', 'VALIDATION_ERROR');
    }
    if (req.body.ops.length > MAX_SYNC_BATCH) {
      throw new ApiError(400, `ops batch cannot exceed ${MAX_SYNC_BATCH} operations`, 'VALIDATION_ERROR');
    }

    const results = await pushOperations(storeId, req.body.ops);
    res.json({
      storeId,
      serverTs: new Date().toISOString(),
      appliedCount: results.filter((r) => r.status === 'APPLIED').length,
      duplicateCount: results.filter((r) => r.status === 'ACK_DUPLICATE').length,
      conflictCount: results.filter((r) => r.status === 'CONFLICT').length,
      invalidCount: results.filter((r) => r.status === 'INVALID').length,
      results,
    });
  } catch (e) {
    next(e);
  }
};

export const pull = async (req, res, next) => {
  try {
    const storeId = assertValidStoreId(req.query?.storeId, { required: true });
    const since = req.query?.since ?? '';
    res.json(await pullChanges(storeId, since));
  } catch (e) {
    next(e);
  }
};
