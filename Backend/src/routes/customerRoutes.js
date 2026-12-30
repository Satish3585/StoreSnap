import { Router } from 'express';
import * as c from '../controllers/customerController.js';

const router = Router();

router.get('/', c.list);
router.post('/', c.create);
router.put('/:customerId', c.update);
router.get('/:customerId/history', c.history);

export default router;
