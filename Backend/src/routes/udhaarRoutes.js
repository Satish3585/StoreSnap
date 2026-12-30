import { Router } from 'express';
import * as c from '../controllers/udhaarController.js';
import { requireRole } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/', c.list);
router.get('/export.csv', requireRole('owner'), c.exportCsv);
router.post('/', c.create);
router.post('/:udhaarId/payments', c.addPayment);
router.post('/:udhaarId/settle', c.settle);

export default router;
