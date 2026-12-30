import { Router } from 'express';
import * as c from '../controllers/repeatPurchaseController.js';

const router = Router();

router.get('/summary', c.summary);
router.get('/nudges', c.listNudges);
router.post('/nudges', c.logNudge);

export default router;
