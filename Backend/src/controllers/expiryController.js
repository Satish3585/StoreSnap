import { getExpiringProducts } from '../services/expiryService.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import ApiError from '../utils/ApiError.js';
import { env } from '../config/environment.js';

export const listExpiring = async (req, res, next) => {
  try {
    const storeId = req.query.storeId
      ? assertValidStoreId(req.query.storeId)
      : req.scopedStoreId || env.defaultStoreId;

    let days = 14;
    if (req.query.days !== undefined && req.query.days !== '') {
      days = Number(req.query.days);
      if (!Number.isFinite(days) || days < -365 || days > 3650) {
        throw new ApiError(400, 'days must be a valid number between -365 and 3650', 'VALIDATION_ERROR');
      }
    }

    res.json(await getExpiringProducts(storeId, days));
  } catch (e) {
    next(e);
  }
};
