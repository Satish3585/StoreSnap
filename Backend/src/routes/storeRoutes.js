import { Router } from 'express';
import * as c from '../controllers/storeController.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { uploadStoreLogoMiddleware } from '../middleware/uploadMiddleware.js';

const router = Router();

router.get('/', c.getStore);
router.put('/', requireRole('owner'), c.updateStore);
router.post('/upload-logo', requireRole('owner'), uploadStoreLogoMiddleware, c.uploadLogo);

export default router;
