import { body, param } from 'express-validator';
import { normalizePhone, phoneMessage } from '../shared/phoneNumber';

/** True when the sign-in names an account by username rather than by phone number. */
const signsInByUsername = (req: any): boolean => req.body?.username !== undefined && req.body?.username !== null && req.body?.username !== '';

export const loginValidation = [
  // A staff account may sign in with its username instead of its phone number.
  body('username')
    .optional({ values: 'falsy' })
    .isString()
    .withMessage('Please enter your username.')
    .bail()
    .trim()
    .isLength({ min: 1, max: 30 })
    .withMessage('That username or password is incorrect. Please try again.'),
  body('phone')
    .if((_value: unknown, { req }: any) => !signsInByUsername(req))
    .trim()
    .notEmpty()
    .withMessage('Please enter your phone number.')
    .custom((value) => normalizePhone(value) !== undefined)
    .withMessage((value: unknown) => phoneMessage(value)),
  body('password')
    .isString()
    .withMessage('Please enter the password.')
    .bail()
    .notEmpty()
    .withMessage('Please enter the password.')
    .bail()
    // bcrypt reads the first 72 bytes and ignores the rest, so anything longer
    // is hashing cost with no security value - and a megabyte of it is a way to
    // keep the CPU busy without ever signing in.
    .isLength({ max: 128 })
    .withMessage('Please enter a shorter password.'),
];

export const sendOTPValidation = [
  body('phone')
    .trim()
    .notEmpty()
    .withMessage('Please enter your phone number.')
    .custom((value) => normalizePhone(value) !== undefined)
    .withMessage((value: unknown) => phoneMessage(value, 'mobile number')),
];

export const verifyOTPValidation = [
  body('phone')
    .trim()
    .notEmpty()
    .withMessage('Please enter your phone number.')
    .custom((value) => normalizePhone(value) !== undefined)
    .withMessage((value: unknown) => phoneMessage(value, 'mobile number')),
  body('otp')
    .trim()
    .notEmpty()
    .withMessage('Please enter the OTP.')
    .matches(/^[0-9]{6}$/)
    .withMessage('Please enter a 6-digit OTP.'),
];

export const changePasswordValidation = [
  body('currentPassword')
    .isString()
    .withMessage('Please enter the current password.')
    .bail()
    .notEmpty()
    .withMessage('Please enter the current password.')
    .bail()
    .isLength({ max: 128 })
    .withMessage('Please enter a shorter password.'),
  body('newPassword')
    .isString()
    .withMessage('Please enter the new password.')
    .bail()
    .isLength({ min: 6, max: 128 })
    .withMessage('Please use between 6 and 128 characters for the new password.')
    .bail()
    .custom((value, { req }) => {
      if (value === req.body?.currentPassword) {
        throw new Error('Please choose a new password that is different from the current one.');
      }
      return true;
    }),
  body('confirmPassword')
    .optional()
    .custom((value, { req }) => {
      if (value !== req.body?.newPassword) {
        throw new Error('The passwords do not match. Please enter the same password twice.');
      }
      return true;
    }),
];

/**
 * The push token this device was given. It is stored and later handed to
 * OneSignal, so it has to be a plain identifier rather than whatever the caller
 * feels like writing into the user record.
 */
export const registerDeviceValidation = [
  body('oneSignalPlayerId')
    .trim()
    .notEmpty()
    .withMessage("We couldn't set up notifications on this device. Please try again.")
    .bail()
    .isLength({ max: 128 })
    .withMessage("We couldn't set up notifications on this device. Please try again.")
    .bail()
    .matches(/^[A-Za-z0-9_:-]+$/)
    .withMessage("We couldn't set up notifications on this device. Please try again."),
];

export const updateOwnAccountValidation = [
  body('name').optional({ values: 'falsy' }).isString().isLength({ max: 100 }).withMessage('Please enter a shorter name.'),
  body('email').optional({ values: 'falsy' }).isEmail().withMessage('Please enter a valid email address.'),
];

export const twoFactorValidation = [
  body('enabled').isBoolean().withMessage('Please turn this setting on or off.'),
];

/** The second step of a multi-account sign-in. */
export const selectAccountValidation = [
  body('preAuthToken')
    .isString()
    .withMessage('That sign-in step has expired. Please sign in again.')
    .bail()
    .notEmpty()
    .withMessage('That sign-in step has expired. Please sign in again.')
    .bail()
    .isLength({ max: 4096 })
    .withMessage('That sign-in step has expired. Please sign in again.'),
  body('userId')
    .isMongoId()
    .withMessage("We couldn't find that user account. It may have been removed."),
];

export const switchAccountValidation = [
  body('targetUserId')
    .isMongoId()
    .withMessage("We couldn't find that account. It may have been removed."),
];

/**
 * institute/member ids are conditionally required (only for their matching
 * targetRole) — the controller itself re-checks this and validates ownership
 * against the tenant, so this layer only rejects structurally wrong input.
 */
export const startImpersonationValidation = [
  body('targetRole')
    .isIn(['mahall', 'survey', 'institute', 'member'])
    .withMessage('Please choose a valid role to switch to.'),
  body('tenantId').isMongoId().withMessage('Please choose a Mahallu.'),
  body('instituteId').optional().isMongoId().withMessage('Please choose an institute.'),
  body('memberId').optional().isMongoId().withMessage('Please choose a member.'),
];

