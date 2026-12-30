import { Router } from 'express';
import * as c from '../controllers/authController.js';
import { validate } from '../middleware/validateMiddleware.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { simpleRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  validateRegister,
  validateLogin,
  validateForgotPassword,
  validateResetPassword,
} from '../validators/authValidator.js';

const router = Router();
const resetLimiter = simpleRateLimit({ windowMs: 15 * 60 * 1000, max: 15, keyPrefix: 'rl_reset' });

router.post('/register', validate(validateRegister), c.register);
router.post('/login', validate(validateLogin), c.login);
router.post('/forgot-password', resetLimiter, validate(validateForgotPassword), c.forgotPassword);
router.post('/reset-password', resetLimiter, validate(validateResetPassword), c.resetPassword);
router.post('/refresh', c.refresh);
router.post('/logout', c.logout);
router.get('/me', requireAuth, c.me);
router.post('/staff', requireAuth, requireRole('owner'), validate(validateRegister), c.createStaff);

export default router;
