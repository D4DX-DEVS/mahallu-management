import { body, param, query } from 'express-validator';
import { idParam, idQuery, listQuery } from './common';

/*
 * Shape checks for the election routes. The controllers check the meaning (ages, closing time, slots against
 * the candidates) and answer in the user's words.
 */

export const electionIdValidation = [idParam('id', 'election')];

export const electionBodyValidation = [
  body('title').optional().isString().withMessage('Please enter a title for the election.').isLength({ max: 200 }),
  body('titleMl').optional({ values: 'null' }).isString().isLength({ max: 200 }),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 2000 }).withMessage('Please keep the description under 2000 characters.'),
  body('slots').optional().isInt({ min: 1, max: 100 }).withMessage('Please enter how many members are to be elected (1 to 100).'),
  body('endsAt').optional().isISO8601().withMessage('Please choose a valid date and time for voting to close.'),
  body('candidateRules').optional({ values: 'null' }).isObject().withMessage('Please check the candidate rules.'),
  body('voterRules').optional({ values: 'null' }).isObject().withMessage('Please check the voter rules.'),
];

export const eligibilityPreviewValidation = [
  body('candidateRules').optional({ values: 'null' }).isObject().withMessage('Please check the candidate rules.'),
  body('voterRules').optional({ values: 'null' }).isObject().withMessage('Please check the voter rules.'),
];

export const electionVotersValidation = [
  idParam('id', 'election'),
  ...listQuery(),
  query('status').optional({ values: 'falsy' }).isIn(['all', 'voted', 'pending']).withMessage('Please choose all, voted or pending.'),
  idQuery('familyId', 'family'),
];

export const voteBodyValidation = [
  body('candidateIds')
    .isArray({ min: 1, max: 100 })
    .withMessage('Please choose the members you are voting for.'),
  body('candidateIds.*').isMongoId().withMessage('Please choose members from the list.'),
];

export const publicCodeValidation = [
  param('code').isString().isLength({ min: 6, max: 20 }).matches(/^[a-z0-9]+$/).withMessage('This voting link is not valid. Please check it with your Mahallu.'),
];

export const publicVerifyValidation = [
  ...publicCodeValidation,
  body('familyId').isString().trim().isLength({ min: 1, max: 40 }).withMessage('Please enter your Family ID.'),
  body('phone').isString().isLength({ min: 10, max: 20 }).withMessage('Please enter a 10-digit mobile number.'),
  body('dateOfBirth').isString().isLength({ min: 8, max: 10 }).withMessage('Please enter your date of birth.'),
  body('memberId').optional({ values: 'falsy' }).isMongoId().withMessage('Please choose your name from the list.'),
];

export const ballotTokenValidation = [
  ...publicCodeValidation,
  body('ballotToken').isString().isLength({ min: 20, max: 2000 }).withMessage('Your session for this election has expired. Please enter your details again.'),
];
