import { Router } from 'express';
import * as c from '../controllers/expiryController.js';

const router = Router();

router.get('/', c.listExpiring);

export default router;
