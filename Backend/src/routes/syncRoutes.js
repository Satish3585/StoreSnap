import { Router } from 'express';
import * as c from '../controllers/syncController.js';

const router = Router();

router.post('/push', c.push);
router.get('/pull', c.pull);

export default router;
