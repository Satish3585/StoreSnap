import { Router } from 'express';
import * as c from '../controllers/orderController.js';
import { validate } from '../middleware/validateMiddleware.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { validateOrder } from '../validators/orderValidator.js';

const router = Router();

router.get('/', c.list);
router.get('/export.csv', requireRole('owner'), c.exportCsv);
router.post('/', validate(validateOrder), c.create);
router.patch('/:orderId/status', c.updateStatus);
router.post('/:orderId/reconcile', c.reconcile);

export default router;
