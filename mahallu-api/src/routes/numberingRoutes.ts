import express from 'express';
import { authMiddleware, allowRoles } from '../middleware/authMiddleware';
import { tenantMiddleware } from '../middleware/tenantMiddleware';
import { getNumbering, previewNumbering, resetNumbering, updateNumbering } from '../controllers/numberingController';

const router = express.Router();

router.use(authMiddleware);
router.use(tenantMiddleware);
// Mahallu admins (and super admins, for the Mahallu picked in the header) only.
router.use(allowRoles(['mahall']));

router.get('/', getNumbering);
router.post('/:series/preview', previewNumbering);
router.put('/:series', updateNumbering);
router.delete('/:series', resetNumbering);

export default router;
