import { Router } from 'express';
import * as c from '../controllers/paymentController.js';
import { tenantGuard } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/upi-link', tenantGuard(), c.getUpiLink);
router.post('/webhook', c.handleWebhook);

export default router;
