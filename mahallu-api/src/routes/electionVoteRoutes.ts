import express from 'express';
import { getPublicElection, verifyPublicVoter, getPublicBallot, castPublicVote } from '../controllers/electionVoteController';
import { electionPublicRateLimiter, electionVerifyRateLimiter } from '../middleware/rateLimit';
import { validationHandler } from '../middleware/validationHandler';
import {
  ballotTokenValidation,
  publicCodeValidation,
  publicVerifyValidation,
  voteBodyValidation,
} from '../validations/electionValidation';

/*
 * The public voting link (no sign-in). A member proves who they are with their Family ID, a mobile number
 * registered for the family and their date of birth, and gets a 30-minute ballot token (sent back in the body).
 * Rate limited per address, and the verify step per address and family.
 */
const router = express.Router();

router.use(electionPublicRateLimiter);

/**
 * @swagger
 * tags:
 *   - name: Election voting link
 *     description: Public voting for members without the app. No sign-in. Never answers 401.
 * /election-vote/{code}:
 *   get:
 *     summary: The election behind a voting link
 *     tags: [Election voting link]
 *     parameters:
 *       - { in: path, name: code, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: 'title, mahalluName, slots, endsAt, status (published = open, closed, cancelled)' }
 *       404: { description: Not a valid link }
 * /election-vote/{code}/verify:
 *   post:
 *     summary: Prove who you are
 *     tags: [Election voting link]
 *     description: |
 *       `phone` may be the member's own mobile number, the family's contact number or another family member's
 *       number. `dateOfBirth` is YYYY-MM-DD (DD-MM-YYYY is accepted too). When two members of the family share
 *       the date of birth the answer is `{ needsChoice: true, choices: [{ memberId, name }] }`: send the same
 *       details again with `memberId`. Details that don't match get one message, whatever was wrong.
 *     parameters:
 *       - { in: path, name: code, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [familyId, phone, dateOfBirth]
 *             properties:
 *               familyId: { type: string, example: 'F-0042' }
 *               phone: { type: string, example: '9876543210' }
 *               dateOfBirth: { type: string, example: '1990-05-21' }
 *               memberId: { type: string }
 *     responses:
 *       200: { description: '{ ballotToken, expiresInSeconds, voter: { name, memberCode } }' }
 *       400: { description: Details don't match }
 *       403: { description: Not on the voter list }
 *       409: { description: Already voted / voting closed }
 *       429: { description: Too many tries }
 * /election-vote/{code}/ballot:
 *   post:
 *     summary: The ballot for a verified voter
 *     tags: [Election voting link]
 *     parameters:
 *       - { in: path, name: code, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [ballotToken], properties: { ballotToken: { type: string } } }
 *     responses:
 *       200: { description: Candidates (id, name, memberCode, familyName, familyCode, gender, age) and families }
 *       403: { description: 'Session expired (expired: true): verify again' }
 * /election-vote/{code}/vote:
 *   post:
 *     summary: Cast the vote
 *     tags: [Election voting link]
 *     parameters:
 *       - { in: path, name: code, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ballotToken, candidateIds]
 *             properties:
 *               ballotToken: { type: string }
 *               candidateIds: { type: array, items: { type: string }, description: '1 to slots distinct candidate ids' }
 *     responses:
 *       201: { description: Vote recorded }
 *       400: { description: Too many / unknown choices }
 *       409: { description: Already voted / voting closed }
 */
router.get('/:code', publicCodeValidation, validationHandler, getPublicElection);
router.post('/:code/verify', electionVerifyRateLimiter, publicVerifyValidation, validationHandler, verifyPublicVoter);
router.post('/:code/ballot', ballotTokenValidation, validationHandler, getPublicBallot);
router.post('/:code/vote', ballotTokenValidation, voteBodyValidation, validationHandler, castPublicVote);

export default router;
