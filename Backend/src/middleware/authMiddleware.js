import { verifyAccessToken } from '../utils/generateToken.js';
import { env } from '../config/environment.js';
import ApiError from '../utils/ApiError.js';

export function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return next(new ApiError(401, 'Authentication token required', 'UNAUTHORIZED'));
  }
  try {
    req.user = verifyAccessToken(header.slice(7));
    return next();
  } catch {
    return next(new ApiError(401, 'Invalid or expired access token', 'INVALID_TOKEN'));
  }
}

export function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      req.user = verifyAccessToken(header.slice(7));
    } catch {
      req.user = null;
    }
  }
  return next();
}

export function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles.map((r) => String(r).toLowerCase()));
  return (req, _res, next) => {
    if (!req.user) {
      if (!env.enforceAuth) return next();
      return next(new ApiError(401, 'Authentication token required', 'UNAUTHORIZED'));
    }
    const role = String(req.user.role || '').toLowerCase();
    if (!allowed.has(role)) {
      return next(
        new ApiError(403, `Role "${role || 'unknown'}" is not permitted for this action`, 'FORBIDDEN_ROLE')
      );
    }
    return next();
  };
}

/**
 * Enforces storeId tenant isolation.
 * - When `required` is true (default in production via ENFORCE_AUTH=true), unauthenticated requests return 401.
 * - Whenever authenticated (req.user present), cross-store access always returns 403.
 */
export function tenantGuard({ required = env.enforceAuth } = {}) {
  return (req, _res, next) => {
    const requestedStoreId =
      req.body?.storeId ?? req.query?.storeId ?? req.params?.storeId ?? '';

    if (required && !req.user) {
      return next(new ApiError(401, 'Authentication token required', 'UNAUTHORIZED'));
    }

    if (req.user && req.user.storeId) {
      if (requestedStoreId && String(requestedStoreId).trim() !== String(req.user.storeId)) {
        return next(
          new ApiError(403, 'Access denied for requested storeId', 'FORBIDDEN_TENANT')
        );
      }
      req.scopedStoreId = String(req.user.storeId);
      return next();
    }

    req.scopedStoreId = requestedStoreId ? String(requestedStoreId).trim() : env.defaultStoreId;
    return next();
  };
}
