import { Router } from 'express';
import * as c from '../controllers/productController.js';
import { validate, validateUploadRequest } from '../middleware/validateMiddleware.js';
import { uploadPackPhotoMiddleware } from '../middleware/uploadMiddleware.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { validateProduct, validateProductUpdate } from '../validators/productValidator.js';

const router = Router();

router.get('/', c.list);
router.get('/export.csv', requireRole('owner'), c.exportCsv);
router.post('/upload-photo', uploadPackPhotoMiddleware, c.uploadPhoto);
router.get('/:productId', c.getOne);
router.post('/', validateUploadRequest, validate(validateProduct), c.create);
router.put('/:productId', validateUploadRequest, validate(validateProductUpdate), c.update);
router.delete('/:productId', requireRole('owner'), c.remove);

export default router;
