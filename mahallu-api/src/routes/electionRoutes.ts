import express from 'express';
import {
  listElections,
  getElection,
  createElection,
  updateElection,
  deleteElection,
  previewEligibility,
  publishElection,
  closeElection,
  cancelElection,
  getElectionResults,
  getElectionVoters,
  getElectionCandidates,
} from '../controllers/electionController';
import { authMiddleware, requireAdmin } from '../middleware/authMiddleware';
import { tenantMiddleware, tenantFilter } from '../middleware/tenantMiddleware';
import { validationHandler } from '../middleware/validationHandler';
import {
  electionIdValidation,
  electionBodyValidation,
  eligibilityPreviewValidation,
  electionVotersValidation,
} from '../validations/electionValidation';

const router = express.Router();

router.use(authMiddleware);
router.use(tenantMiddleware);
router.use(tenantFilter);
// Elections for the Mahallu committee are run by the Mahallu admin (a super admin picks a Mahallu first).
router.use(requireAdmin);

/**
 * @swagger
 * tags:
 *   - name: Elections
 *     description: |
 *       Mahallu committee elections. There are no nominations: every member who meets the candidate rules is on
 *       the ballot, and every member who meets the voter rules may vote, for exactly `slots` members, never themselves.
 *       Family heads vote in the member app (/member-user/elections); other members vote through the public link
 *       (/election-vote/{code}) after giving their Family ID, a family mobile number and their date of birth.
 * /elections:
 *   get:
 *     summary: List the Mahallu's elections
 *     tags: [Elections]
 *     description: Newest first, with how many have voted (votedCount). `status` is the effective status (an open election past its closing time reads closed).
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Elections
 *   post:
 *     summary: Create an election (draft)
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, slots, endsAt]
 *             properties:
 *               title: { type: string, example: 'Mahallu committee election 2027' }
 *               titleMl: { type: string }
 *               description: { type: string }
 *               slots: { type: integer, minimum: 1, maximum: 100, example: 11 }
 *               endsAt: { type: string, format: date-time, example: '2027-01-10T18:00:00+05:30' }
 *               candidateRules:
 *                 type: object
 *                 properties:
 *                   minAge: { type: integer, example: 25 }
 *                   maxAge: { type: integer, example: 70 }
 *                   gender: { type: string, enum: [any, male, female], example: male }
 *               voterRules:
 *                 type: object
 *                 properties:
 *                   minAge: { type: integer, example: 18 }
 *                   maxAge: { type: integer }
 *                   gender: { type: string, enum: [any, male, female], example: any }
 *     responses:
 *       201:
 *         description: Draft created
 *       400:
 *         description: Invalid details
 */
router.get('/', listElections);
router.post('/', electionBodyValidation, validationHandler, createElection);

/**
 * @swagger
 * /elections/eligibility-preview:
 *   post:
 *     summary: Count the members the rules let stand and vote
 *     tags: [Elections]
 *     description: Returns members, candidates, voters, voterHeads (family heads who can vote in the app), votersWithoutDob (can't use the public link), candidatesAgeUnknown and votersAgeUnknown.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Counts
 */
router.post('/eligibility-preview', eligibilityPreviewValidation, validationHandler, previewEligibility);

/**
 * @swagger
 * /elections/{id}:
 *   get:
 *     summary: Get an election
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Election }
 *       404: { description: Not found }
 *   put:
 *     summary: Update an election
 *     tags: [Elections]
 *     description: A draft can change everything. A published election can only change its title, description and closing time (extending reopens an election whose time ran out). Closed and cancelled elections can't change.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Updated }
 *       409: { description: Field locked after publishing }
 *   delete:
 *     summary: Delete a draft election
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 *       409: { description: Not a draft (cancel it instead) }
 */
router.get('/:id', electionIdValidation, validationHandler, getElection);
router.put('/:id', electionIdValidation, electionBodyValidation, validationHandler, updateElection);
router.delete('/:id', electionIdValidation, validationHandler, deleteElection);

/**
 * @swagger
 * /elections/{id}/publish:
 *   post:
 *     summary: Publish (open voting)
 *     tags: [Elections]
 *     description: Fixes the candidate and voter lists as of now, creates the public link code and tells the family heads on the voter list (in-app notification and push). Refused when fewer members can stand than there are slots, or nobody can vote.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Published }
 *       400: { description: Not enough candidates / no voters / closing time passed }
 * /elections/{id}/close:
 *   post:
 *     summary: Close voting now
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Closed }
 * /elections/{id}/cancel:
 *   post:
 *     summary: Cancel a published election
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Cancelled }
 */
router.post('/:id/publish', electionIdValidation, validationHandler, publishElection);
router.post('/:id/close', electionIdValidation, validationHandler, closeElection);
router.post('/:id/cancel', electionIdValidation, validationHandler, cancelElection);

/**
 * @swagger
 * /elections/{id}/results:
 *   get:
 *     summary: Results
 *     tags: [Elections]
 *     description: |
 *       stats (voters, voted, pending, turnout %, byChannel app/link, averageChoices, lastVoteAt) and every
 *       candidate ranked by votes (rank, votes, percent of voters who voted, isWinner, tied). The top `slots`
 *       candidates with at least one vote are winners; tieAtCutoff says when a tie crosses the last slot.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Results }
 *       409: { description: Still a draft }
 * /elections/{id}/voters:
 *   get:
 *     summary: Voter list (who voted, for whom, and who is pending)
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string, enum: [all, voted, pending] } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: familyId, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer, maximum: 100 } }
 *     responses:
 *       200: { description: 'Voters (each with voted, votedAt, channel and choices), counts { all, voted, pending }, families (for a filter) and pagination' }
 * /elections/{id}/candidates:
 *   get:
 *     summary: The ballot (candidates and their families)
 *     tags: [Elections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Candidates and families }
 */
router.get('/:id/results', electionIdValidation, validationHandler, getElectionResults);
router.get('/:id/voters', electionVotersValidation, validationHandler, getElectionVoters);
router.get('/:id/candidates', electionIdValidation, validationHandler, getElectionCandidates);

export default router;
