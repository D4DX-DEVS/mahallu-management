import express from 'express';
import {
  getOwnProfile,
  getOwnOverview,
  updateOwnProfile,
  getOwnPayments,
  getOwnVarisangya,
  getOwnWallet,
  getOwnWalletTransactions,
  requestVarisangyaPayment,
  requestZakatPayment,
  getOwnRegistrations,
  requestNikahRegistration,
  requestDeathRegistration,
  requestNOC,
  resubmitRegistration,
  deleteOwnRegistration,
  getOwnNotifications,
  getCommunityPrograms,
  getPublicFeeds,
  getPublicBanners,
  getOwnFamilyMembers,
  getOwnCertificates,
  downloadOwnCertificate,
} from '../controllers/memberUserController';
import { createFamilyMember } from '../controllers/familyHeadController';
import { listMyElections, getMyElection, voteInMyElection } from '../controllers/electionVoteController';
import { electionIdValidation, voteBodyValidation } from '../validations/electionValidation';
import { authMiddleware, memberUserOnly } from '../middleware/authMiddleware';
import { validationHandler } from '../middleware/validationHandler';
import {
  listQueryValidation,
  paymentsQueryValidation,
  registrationsQueryValidation,
  updateOwnProfileValidation,
  createFamilyMemberValidation,
  varisangyaPaymentValidation,
  zakatPaymentValidation,
  nikahRequestValidation,
  deathRequestValidation,
  nocRequestValidation,
  ownRegistrationParamValidation,
  resubmitRegistrationValidation,
  certificatesQueryValidation,
  ownCertificateParamValidation,
} from '../validations/memberUserValidation';

const router = express.Router();

// All routes require authentication and member user role
router.use(authMiddleware);
router.use(memberUserOnly);

/**
 * @swagger
 * /member-user/profile:
 *   get:
 *     summary: Get own member profile
 *     tags: [Member User]
 *     description: |
 *       Get the authenticated member user's own profile information.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Member profile retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: '#/components/schemas/Member'
 *       404:
 *         description: Member profile not found or not linked
 */
router.get('/profile', getOwnProfile);
router.get('/overview', getOwnOverview);

/**
 * @swagger
 * /member-user/profile:
 *   put:
 *     summary: Update own member profile
 *     tags: [Member User]
 *     description: |
 *       Update limited fields of the authenticated member user's profile.
 *       Only phone and email can be updated by member users.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               phone:
 *                 type: string
 *               email:
 *                 type: string
 *     responses:
 *       200:
 *         description: Profile updated successfully
 *       404:
 *         description: Member profile not found
 */
router.put('/profile', updateOwnProfileValidation, validationHandler, updateOwnProfile);

/**
 * @swagger
 * /member-user/family-members:
 *   post:
 *     summary: Add a member to your own family
 *     tags: [Member User]
 *     description: |
 *       A Family Head adds a person to their own family. The family, Mahallu and status come from the
 *       server; only the person's details are read. The person gets no sign-in: only the head signs in.
 *       The family must be approved.
 *       **Access:** the Family Head only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, gender]
 *             properties:
 *               name: { type: string }
 *               nameMl: { type: string }
 *               gender: { type: string }
 *               dateOfBirth: { type: string, format: date }
 *               phone: { type: string, description: '10 digits for an Indian number, or + and the country code for any other (+971501234567)' }
 *               relationship: { type: string }
 *               relationshipOther: { type: string }
 *               maritalStatus: { type: string }
 *               marriageCount: { type: integer }
 *               bloodGroup: { type: string }
 *               healthStatus: { type: string, enum: [healthy, under_treatment, chronic, disabled, critical, recovering] }
 *               healthNotes: { type: string }
 *               education: { type: string }
 *               externalInstitution: { type: string }
 *               occupation: { type: string }
 *               occupationSector: { type: string }
 *               monthlyIncomeRange: { type: string }
 *               skills: { type: array, items: { type: string } }
 *     responses:
 *       201:
 *         description: Member added
 *       403:
 *         description: Not a Family Head
 *       409:
 *         description: Family not approved, or the person (or phone number) already exists
 */
router.post('/family-members', createFamilyMemberValidation, validationHandler, createFamilyMember);

/**
 * @swagger
 * /member-user/payments:
 *   get:
 *     summary: Get own payment history
 *     tags: [Member User]
 *     description: |
 *       Get payment history (Varisangya and Zakat) for the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [varisangya, zakat]
 *         description: Filter by payment type
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Payment history retrieved successfully
 */
router.get('/payments', paymentsQueryValidation, validationHandler, getOwnPayments);

/**
 * @swagger
 * /member-user/varisangya:
 *   get:
 *     summary: Own varisangya payments and where the family / person stands for the year
 *     tags: [Member User]
 *     description: |
 *       `memberVarisangya` and `familyVarisangya` list the payments (each may carry `periodFrom`, `periodTo`,
 *       `periodMonths` and `coverage` = regular | advance | arrears | mixed). `dues.family` and `dues.personal`
 *       (null when the member has no personal varisangya) give monthlyAmount, monthsDue, expectedAmount,
 *       paidAmount, dueAmount, advanceAmount, paidMonths and paidThrough ('YYYY-MM') for `year`.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: year, schema: { type: integer }, description: 'Default: the current year' }
 *     responses:
 *       200:
 *         description: '{ memberVarisangya, familyVarisangya, dues: { family, personal }, summary }'
 */
router.get('/varisangya', listQueryValidation, validationHandler, getOwnVarisangya);

/**
 * @swagger
 * /member-user/wallet:
 *   get:
 *     summary: Get own wallet balance
 *     tags: [Member User]
 *     description: |
 *       Get wallet balance for the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Wallet balance retrieved successfully
 */
router.get('/wallet', getOwnWallet);

/**
 * @swagger
 * /member-user/wallet/transactions:
 *   get:
 *     summary: Get own wallet transactions
 *     tags: [Member User]
 *     description: |
 *       Get transaction history for the authenticated member user's wallet.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Transactions retrieved successfully
 */
router.get('/wallet/transactions', listQueryValidation, validationHandler, getOwnWalletTransactions);

/**
 * @swagger
 * /member-user/payments/varisangya:
 *   post:
 *     summary: Request Varisangya payment
 *     tags: [Member User]
 *     description: |
 *       Submit a Varisangya payment request. The payment will be linked to the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - amount
 *               - paymentDate
 *             properties:
 *               amount:
 *                 type: number
 *               paymentDate:
 *                 type: string
 *                 format: date
 *               paymentMethod:
 *                 type: string
 *               receiptNo:
 *                 type: string
 *               remarks:
 *                 type: string
 *               payFor:
 *                 type: string
 *                 enum: [family, personal]
 *                 description: "personal = the member's own varisangya (only when the admin set one up). Default family."
 *               periodFrom:
 *                 type: string
 *                 example: '2026-01'
 *                 description: Optional first month this payment covers (YYYY-MM). Give both or neither.
 *               periodTo:
 *                 type: string
 *                 example: '2026-12'
 *                 description: Optional last month this payment covers (YYYY-MM). Up to 60 months.
 *     responses:
 *       201:
 *         description: Payment request submitted successfully
 */
router.post('/payments/varisangya', varisangyaPaymentValidation, validationHandler, requestVarisangyaPayment);

/**
 * @swagger
 * /member-user/payments/zakat:
 *   post:
 *     summary: Request Zakat payment
 *     tags: [Member User]
 *     description: |
 *       Submit a Zakat payment request. The payment will be linked to the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - amount
 *               - paymentDate
 *             properties:
 *               amount:
 *                 type: number
 *               paymentDate:
 *                 type: string
 *                 format: date
 *               paymentMethod:
 *                 type: string
 *               receiptNo:
 *                 type: string
 *               category:
 *                 type: string
 *               remarks:
 *                 type: string
 *     responses:
 *       201:
 *         description: Payment request submitted successfully
 */
router.post('/payments/zakat', zakatPaymentValidation, validationHandler, requestZakatPayment);

/**
 * @swagger
 * /member-user/registrations:
 *   get:
 *     summary: Get own registrations
 *     tags: [Member User]
 *     description: |
 *       Get all registrations (Nikah, Death, NOC) for the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [nikah, death, noc]
 *         description: Filter by registration type
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Registrations retrieved successfully
 */
router.get('/registrations', registrationsQueryValidation, validationHandler, getOwnRegistrations);

/**
 * @swagger
 * /member-user/certificates:
 *   get:
 *     summary: Get own certificates
 *     tags: [Member User]
 *     description: |
 *       Issued (not revoked) certificates of the member and their family/house:
 *       `{ _id, type, certificateNo, issuedAt, subjectName, status: 'issued' }`. **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *           enum: [nikah, death, noc]
 *     responses:
 *       200:
 *         description: Certificates retrieved successfully
 * /member-user/certificates/{id}/download:
 *   get:
 *     summary: Get a short-lived download link for an own certificate
 *     tags: [Member User]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Link returned in data.url
 *       404:
 *         description: Not found, or not a certificate of the member or their family
 *       410:
 *         description: The certificate has been revoked
 */
router.get('/certificates', certificatesQueryValidation, validationHandler, getOwnCertificates);
router.get('/certificates/:id/download', ownCertificateParamValidation, validationHandler, downloadOwnCertificate);

/**
 * @swagger
 * /member-user/registrations/nikah:
 *   post:
 *     summary: Request Nikah registration
 *     tags: [Member User]
 *     description: |
 *       Submit a Nikah (marriage) registration request. The authenticated member user will be set as the groom.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - brideName
 *               - nikahDate
 *             properties:
 *               brideName:
 *                 type: string
 *               brideAge:
 *                 type: number
 *               brideId:
 *                 type: string
 *               nikahDate:
 *                 type: string
 *                 format: date
 *               waliName:
 *                 type: string
 *               witness1:
 *                 type: string
 *               witness2:
 *                 type: string
 *               mahrAmount:
 *                 type: number
 *               mahrDescription:
 *                 type: string
 *     responses:
 *       201:
 *         description: Registration request submitted successfully
 */
router.post('/registrations/nikah', nikahRequestValidation, validationHandler, requestNikahRegistration);

/**
 * @swagger
 * /member-user/registrations/death:
 *   post:
 *     summary: Request Death registration
 *     tags: [Member User]
 *     description: |
 *       Submit a Death registration request. The authenticated member user will be set as the deceased.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - deathDate
 *             properties:
 *               deathDate:
 *                 type: string
 *                 format: date
 *               placeOfDeath:
 *                 type: string
 *               causeOfDeath:
 *                 type: string
 *               informantName:
 *                 type: string
 *               informantRelation:
 *                 type: string
 *               informantPhone:
 *                 type: string
 *     responses:
 *       201:
 *         description: Registration request submitted successfully
 */
router.post('/registrations/death', deathRequestValidation, validationHandler, requestDeathRegistration);

/**
 * @swagger
 * /member-user/registrations/noc:
 *   post:
 *     summary: Request NOC (No Objection Certificate)
 *     tags: [Member User]
 *     description: |
 *       Submit a NOC request. The authenticated member user will be set as the applicant.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - purpose
 *               - type
 *             properties:
 *               purpose:
 *                 type: string
 *               type:
 *                 type: string
 *                 enum: [common, nikah]
 *               nikahRegistrationId:
 *                 type: string
 *                 description: Required if type is 'nikah'
 *     responses:
 *       201:
 *         description: NOC request submitted successfully
 */
router.post('/registrations/noc', nocRequestValidation, validationHandler, requestNOC);

// Edit + resubmit an own registration while status is pending / correction_required
router.put('/registrations/:type/:id', resubmitRegistrationValidation, validationHandler, resubmitRegistration);

// Cancel/delete an own registration while it hasn't been approved yet
router.delete('/registrations/:type/:id', ownRegistrationParamValidation, validationHandler, deleteOwnRegistration);

/**
 * @swagger
 * /member-user/notifications:
 *   get:
 *     summary: Get own notifications
 *     tags: [Member User]
 *     description: |
 *       Get notifications sent to the authenticated member user.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Notifications retrieved successfully
 */
router.get('/notifications', listQueryValidation, validationHandler, getOwnNotifications);

/**
 * @swagger
 * /member-user/programs:
 *   get:
 *     summary: Get community programs
 *     tags: [Member User]
 *     description: |
 *       Get active community programs (view only).
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Programs retrieved successfully
 */
router.get('/programs', listQueryValidation, validationHandler, getCommunityPrograms);

/**
 * @swagger
 * /member-user/feeds:
 *   get:
 *     summary: Get public feeds
 *     tags: [Member User]
 *     description: |
 *       Get public community feeds and announcements.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Feeds retrieved successfully
 */
/**
 * @swagger
 * /member-user/banners:
 *   get:
 *     summary: Get active banners
 *     tags: [Member User]
 *     description: |
 *       Get active banners for the member's mahallu community.
 *       Only returns banners with status 'active' and within their valid date range.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Banners retrieved successfully
 *       404:
 *         description: Member profile not found or not linked
 */
router.get('/banners', listQueryValidation, validationHandler, getPublicBanners);

router.get('/feeds', listQueryValidation, validationHandler, getPublicFeeds);

/**
 * @swagger
 * /member-user/family-members:
 *   get:
 *     summary: Get own family members
 *     tags: [Member User]
 *     description: |
 *       Get all members from the authenticated member user's family.
 *       **Access:** Member User only
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page
 *     responses:
 *       200:
 *         description: Family members retrieved successfully
 *       404:
 *         description: Member not found or not linked to a family
 */
router.get('/family-members', listQueryValidation, validationHandler, getOwnFamilyMembers);

/**
 * @swagger
 * /member-user/elections:
 *   get:
 *     summary: Elections of my Mahallu
 *     tags: [Member User]
 *     description: |
 *       Published and closed elections, open ones first. Each has status (published = voting open, closed),
 *       eligible (on the voter list), hasVoted, votedAt, canVote, slots, endsAt, candidateCount, and the public
 *       link (publicCode, voteUrl when PUBLIC_WEB_URL is set) so a family head can share it with family members
 *       who don't have the app.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Elections }
 * /member-user/elections/{id}:
 *   get:
 *     summary: An election and its ballot
 *     tags: [Member User]
 *     description: |
 *       The election, my voting state (eligible, hasVoted, votedAt, myChoices, canVote) and, when I can vote or
 *       have voted, every candidate (id, name, nameMl, memberCode, familyId, familyName, familyCode, gender, age)
 *       and the families (for a family filter). There are no nominations: every eligible member is a candidate,
 *       including me. Choose 1 to `slots` candidates.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Election with ballot }
 *       404: { description: Not found }
 * /member-user/elections/{id}/vote:
 *   post:
 *     summary: Vote
 *     tags: [Member User]
 *     description: One vote per member; it can't be changed.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [candidateIds]
 *             properties:
 *               candidateIds: { type: array, items: { type: string }, description: '1 to slots distinct candidate ids' }
 *     responses:
 *       201: { description: Vote recorded }
 *       400: { description: Too many / unknown choices }
 *       403: { description: Not on the voter list }
 *       409: { description: Already voted / voting closed }
 */
router.get('/elections', listMyElections);
router.get('/elections/:id', electionIdValidation, validationHandler, getMyElection);
router.post('/elections/:id/vote', electionIdValidation, voteBodyValidation, validationHandler, voteInMyElection);

export default router;
