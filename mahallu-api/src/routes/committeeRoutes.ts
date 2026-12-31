import express from 'express';
import {
  getAllCommittees,
  getCommitteeById,
  createCommittee,
  updateCommittee,
  deleteCommittee,
  getCommitteeMeetings,
  getMahalluCommittee,
  saveMahalluCommittee,
  startNewMahalluTerm,
  getMahalluCommitteeHistory,
  updatePastMahalluCommittee,
  deletePastMahalluCommittee,
} from '../controllers/committeeController';
import { authMiddleware, requireAdmin } from '../middleware/authMiddleware';
import { tenantMiddleware, tenantFilter } from '../middleware/tenantMiddleware';
import { validationHandler } from '../middleware/validationHandler';
import {
  createCommitteeValidation,
  updateCommitteeValidation,
  getCommitteeValidation,
  deleteCommitteeValidation,
  saveMahalluCommitteeValidation,
  startNewMahalluTermValidation,
  updatePastMahalluCommitteeValidation,
  deletePastMahalluCommitteeValidation,
} from '../validations/committeeValidation';
import { param } from 'express-validator';
import { idParam, listQuery } from '../validations/common';

const router = express.Router();

router.use(authMiddleware);
router.use(tenantMiddleware);
router.use(tenantFilter);
// Committees are run by the Mahallu admin.
router.use(requireAdmin);

/**
 * @swagger
 * /committees:
 *   get:
 *     summary: Get all committees
 *     tags: [Committees]
 *     description: |
 *       Retrieve all committees with pagination and filtering.
 *       **Access:** Super Admin (all tenants), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [active, inactive]
 *         example: active
 *         description: Filter by status
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         example: finance
 *         description: Search by name or description
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         example: 1
 *         description: Page number for pagination
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 10
 *         example: 10
 *         description: Number of items per page
 *     responses:
 *       200:
 *         description: List of committees retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Committee'
 *                 pagination:
 *                   $ref: '#/components/schemas/Pagination'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get('/', listQuery(), validationHandler, getAllCommittees);

/**
 * @swagger
 * /committees/mahallu:
 *   get:
 *     summary: Get the Mahallu (governing) committee
 *     tags: [Committees]
 *     description: |
 *       The tenant's governing committee with its office bearers, or `null` when there is none. A committee
 *       whose term end date has passed is moved to previous committees first, so it then answers `null`.
 *     security:
 *       - bearerAuth: []
 *   put:
 *     summary: Create or update the Mahallu committee
 *     tags: [Committees]
 *     description: |
 *       Body: `{ name?, nameMl?, description?, termStartDate?, termEndDate?, status?,
 *       officeBearers: [{ member, role }] }`. President, Secretary and Treasurer can each be held by one person.
 *       `termEndDate` can't be in the past (400): an ended term belongs under previous committees.
 *     security:
 *       - bearerAuth: []
 */
router.get('/mahallu', getMahalluCommittee);
router.put('/mahallu', saveMahalluCommitteeValidation, validationHandler, saveMahalluCommittee);

/**
 * @swagger
 * /committees/mahallu/new-term:
 *   post:
 *     summary: Start a new Mahallu committee term
 *     tags: [Committees]
 *     description: |
 *       The current Mahallu committee becomes a past term (its meetings stay with it) and a new current
 *       committee is created. Body: `{ termStartDate, termEndDate?, name?, nameMl?, previousTermEndDate?,
 *       copyOfficeBearers? }`. `previousTermEndDate` defaults to the current term's end date when that is not
 *       after the new start, else the day before the new start. `copyOfficeBearers` defaults to true.
 *     security:
 *       - bearerAuth: []
 * /committees/mahallu/history:
 *   get:
 *     summary: Earlier Mahallu committee terms
 *     tags: [Committees]
 *     description: |
 *       Past terms, newest first, each with `meetingCount`. A committee lands here by "Start new term", or by
 *       itself once its term end date has passed (checked when the committee page loads, and daily).
 *     security:
 *       - bearerAuth: []
 * /committees/mahallu/history/{id}:
 *   put:
 *     summary: Edit an earlier Mahallu committee term
 *     tags: [Committees]
 *     description: |
 *       Body: `{ name?, nameMl?, termStartDate, termEndDate, officeBearers: [{ role, member? , memberName? }] }`.
 *       Each office bearer needs a member of this Mahallu or a typed name.
 *     security:
 *       - bearerAuth: []
 *   delete:
 *     summary: Delete an earlier Mahallu committee term
 *     tags: [Committees]
 *     description: Refused with 409 when the term has meetings on record.
 *     security:
 *       - bearerAuth: []
 */
router.post('/mahallu/new-term', startNewMahalluTermValidation, validationHandler, startNewMahalluTerm);
router.get('/mahallu/history', getMahalluCommitteeHistory);
router.put('/mahallu/history/:id', updatePastMahalluCommitteeValidation, validationHandler, updatePastMahalluCommittee);
router.delete('/mahallu/history/:id', deletePastMahalluCommitteeValidation, validationHandler, deletePastMahalluCommittee);

/**
 * @swagger
 * /committees/{id}:
 *   get:
 *     summary: Get committee by ID
 *     tags: [Committees]
 *     description: |
 *       Get a specific committee by ID with member details.
 *       **Access:** Super Admin (all tenants), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         example: '507f1f77bcf86cd799439018'
 *         description: MongoDB ObjectId of the committee
 *     responses:
 *       200:
 *         description: Committee details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Committee'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.get('/:id', getCommitteeValidation, validationHandler, getCommitteeById);

/**
 * @swagger
 * /committees/{id}/meetings:
 *   get:
 *     summary: Get committee meetings
 *     tags: [Committees]
 *     description: |
 *       Get all meetings for a specific committee.
 *       **Access:** Super Admin (all tenants), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         example: '507f1f77bcf86cd799439018'
 *         description: MongoDB ObjectId of the committee
 *     responses:
 *       200:
 *         description: List of committee meetings
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Meeting'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.get('/:id/meetings', [param('id').isMongoId().withMessage('Invalid committee ID')], validationHandler, getCommitteeMeetings);

/**
 * @swagger
 * /committees:
 *   post:
 *     summary: Create a new committee
 *     tags: [Committees]
 *     description: |
 *       Create a new committee.
 *       **Access:** Super Admin (any tenant), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateCommitteeRequest'
 *           examples:
 *             basicCommittee:
 *               summary: Create basic committee
 *               value:
 *                 name: 'Finance Committee'
 *             completeCommittee:
 *               summary: Create committee with members
 *               value:
 *                 name: 'Finance Committee'
 *                 description: 'Manages financial matters'
 *                 members:
 *                   - '507f1f77bcf86cd799439014'
 *                   - '507f1f77bcf86cd799439015'
 *                 status: 'active'
 *     responses:
 *       201:
 *         description: Committee created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Committee'
 *       400:
 *         $ref: '#/components/responses/ValidationError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post('/', createCommitteeValidation, validationHandler, createCommittee);

/**
 * @swagger
 * /committees/{id}:
 *   put:
 *     summary: Update committee
 *     tags: [Committees]
 *     description: |
 *       Update committee details.
 *       **Access:** Super Admin (all tenants), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         example: '507f1f77bcf86cd799439018'
 *         description: MongoDB ObjectId of the committee
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdateCommitteeRequest'
 *     responses:
 *       200:
 *         description: Committee updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/Committee'
 *       400:
 *         $ref: '#/components/responses/ValidationError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.put('/:id', updateCommitteeValidation, validationHandler, updateCommittee);

/**
 * @swagger
 * /committees/{id}:
 *   delete:
 *     summary: Delete committee
 *     tags: [Committees]
 *     description: |
 *       Delete a committee.
 *       **Access:** Super Admin (all tenants), Mahall Admin (own tenant)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         example: '507f1f77bcf86cd799439018'
 *         description: MongoDB ObjectId of the committee
 *     responses:
 *       200:
 *         description: Committee deleted successfully
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.delete('/:id', deleteCommitteeValidation, validationHandler, deleteCommittee);

export default router;

