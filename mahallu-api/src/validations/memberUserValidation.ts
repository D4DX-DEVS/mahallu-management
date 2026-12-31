import { body, param, query } from 'express-validator';
import { isStoredPhone, phoneMessage } from '../shared/phoneNumber';
import { EMAIL_KEEP_AS_TYPED } from './common';
import { sanitizeRichText } from '../utils/htmlSanitizer';
import { validCategoryValue } from './categoryValueValidation';

/**
 * Rules for `/api/member-user/*` — the twenty endpoints the member portal and
 * the mobile app talk to.
 *
 * The controllers already scope every read and write to the caller's own member
 * record and allowlist which fields a member may set, so identity and ownership
 * were never the hole. What was missing is the *shape* of what they send: an
 * amount could be `1e308`, a payment could be dated in year 9999, a name could
 * be a megabyte of text, and a bad `:id` in the path reached Mongoose as a cast
 * failure. Everything below is field-level; nothing here re-decides ownership.
 */

/** No money value in this product is larger than this. Keeps `1e308` out of a Number field. */
const MAX_AMOUNT = 10_000_000;

/** The health statuses the member forms offer. */
const HEALTH_STATUSES = ['healthy', 'under_treatment', 'chronic', 'disabled', 'critical', 'recovering'];

/** Dates outside this window are a typo or a probe, never a real record. */
const EARLIEST_DATE = '1900-01-01';

const isNotFuture = (value: string, label: string) => {
  const date = new Date(value);
  // End of today, so a submission made today is never rejected for being "future".
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  if (date.getTime() > endOfToday.getTime()) {
    throw new Error(label);
  }
  return true;
};

/** A required person's name — the field a form marks with an asterisk. */
const requiredName = (field: string, label: string) =>
  body(field)
    .trim()
    .notEmpty()
    .withMessage(`Please enter the ${label}.`)
    .isLength({ min: 2, max: 100 })
    .withMessage(`Please keep the ${label} between 2 and 100 characters.`);

const optionalName = (field: string, label: string) =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage(`Please keep the ${label} between 2 and 100 characters.`);

const optionalText = (field: string, label: string, max = 500) =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max })
    .withMessage(`Please keep the ${label} to ${max} characters or less.`);

/**
 * Free text that the CMS renders as HTML (NOC purpose / description). Sanitized
 * before the length check so only allow-listed markup is ever stored.
 */
const optionalRichText = (field: string, label: string, max = 500) =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .customSanitizer(sanitizeRichText)
    .isLength({ max })
    .withMessage(`Please keep the ${label} to ${max} characters or less.`);

const optionalAge = (field: string, label: string) =>
  body(field)
    .optional({ values: 'falsy' })
    .isInt({ min: 0, max: 120 })
    .withMessage(`Please enter a valid ${label}.`);

const optionalPhone = (field: string, label: string) =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .custom(isStoredPhone)
    .withMessage((value: unknown) => phoneMessage(value, label));

const optionalMemberRef = (field: string, label: string) =>
  body(field)
    .optional({ values: 'falsy' })
    .isMongoId()
    .withMessage(`Please select a valid ${label}.`);

/** Attached document ids: a short list of real ids, never an arbitrary payload. */
const documentIds = body('documents')
  .optional()
  .isArray({ max: 20 })
  .withMessage('Please attach 20 documents or fewer.')
  .bail()
  .custom((values: unknown[]) => {
    if (values.some((v) => typeof v !== 'string' || !/^[a-fA-F0-9]{24}$/.test(v))) {
      throw new Error('One of the attached files is no longer available. Please attach it again.');
    }
    return true;
  });

/** Page and limit, on every list endpoint the portal calls. */
export const listQueryValidation = [
  query('page')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 100000 })
    .withMessage('Please choose a valid page.'),
  query('limit')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 100 })
    .withMessage('Please request between 1 and 100 items at a time.'),
];

export const paymentsQueryValidation = [
  ...listQueryValidation,
  query('type')
    .optional({ values: 'falsy' })
    .isIn(['varisangya', 'zakat'])
    .withMessage('Please choose a valid payment type.'),
];

export const registrationsQueryValidation = [
  ...listQueryValidation,
  query('type')
    .optional({ values: 'falsy' })
    .isIn(['nikah', 'death', 'noc'])
    .withMessage('Please choose a valid registration type.'),
];

/** `?type=` on the member certificate list: the registration type the certificate was issued for. */
export const certificatesQueryValidation = registrationsQueryValidation;

/** `:id` on the member certificate download. */
export const ownCertificateParamValidation = [
  param('id').isMongoId().withMessage("We couldn't find that certificate. It may have been removed."),
];

/**
 * The two fields a member may change on their own record. The controller
 * allowlists them; these decide whether the values are usable.
 */
export const updateOwnProfileValidation = [
  body('phone')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isStoredPhone)
    .withMessage((value: unknown) => phoneMessage(value)),
  body('email')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 254 })
    .withMessage('Please enter a shorter email address.')
    .bail()
    .isEmail()
    .withMessage('Please enter a valid email address.')
    .normalizeEmail(EMAIL_KEEP_AS_TYPED),
];

const paymentBase = [
  body('amount')
    .notEmpty()
    .withMessage('Please enter the amount.')
    .bail()
    .isFloat({ min: 1, max: MAX_AMOUNT })
    .withMessage(`Please enter an amount between 1 and ${MAX_AMOUNT.toLocaleString('en-IN')}.`),
  body('paymentDate')
    .notEmpty()
    .withMessage('Please choose the payment date.')
    .bail()
    .isISO8601()
    .withMessage('Please choose a valid payment date.')
    .bail()
    .isAfter(EARLIEST_DATE)
    .withMessage('Please choose a valid payment date.')
    .custom((value) => isNotFuture(value, 'The payment date cannot be in the future.')),
  body('paymentMethod')
    .optional({ values: 'falsy' })
    .trim()
    .isIn(['cash', 'upi', 'bank', 'cheque', 'card', 'other'])
    .withMessage('Please choose a valid payment method.'),
  optionalText('remarks', 'remarks', 300),
];

export const varisangyaPaymentValidation = [
  ...paymentBase,
  body('payFor').optional({ values: 'falsy' }).isIn(['family', 'personal']).withMessage('Please choose family or personal varisangya.'),
  body('periodFrom').optional({ values: 'falsy' }).isString().bail().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('Please choose a valid month (YYYY-MM).'),
  body('periodTo').optional({ values: 'falsy' }).isString().bail().matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage('Please choose a valid month (YYYY-MM).'),
];

export const zakatPaymentValidation = [
  ...paymentBase,
  optionalText('category', 'category', 100),
];

export const nikahRequestValidation = [
  body('mahallMemberType')
    .optional({ values: 'falsy' })
    .isIn(['groom', 'bride'])
    .withMessage('Please choose whether the Mahallu member is the groom or the bride.'),
  optionalName('brideName', 'bride’s name'),
  optionalName('groomName', 'groom’s name'),
  optionalName('brideNameMl', 'bride’s name'),
  optionalName('groomNameMl', 'groom’s name'),
  optionalAge('brideAge', 'age for the bride'),
  optionalAge('groomAge', 'age for the groom'),
  body('nikahDate')
    .notEmpty()
    .withMessage('Please choose the nikah date.')
    .bail()
    .isISO8601()
    .withMessage('Please choose a valid nikah date.')
    .bail()
    .isAfter(EARLIEST_DATE)
    .withMessage('Please choose a valid nikah date.'),
  optionalText('venue', 'venue', 200),
  optionalName('waliName', 'wali’s name'),
  optionalName('witness1', 'first witness’s name'),
  optionalName('witness2', 'second witness’s name'),
  body('mahrAmount')
    .optional({ values: 'falsy' })
    .isFloat({ min: 0, max: MAX_AMOUNT })
    .withMessage('Please enter a valid mahr amount.'),
  optionalText('mahrDescription', 'mahr details', 300),
  optionalMemberRef('subjectMemberId', 'family member'),
  documentIds,
];

export const deathRequestValidation = [
  body('deathDate')
    .notEmpty()
    .withMessage('Please choose the date of death.')
    .bail()
    .isISO8601()
    .withMessage('Please choose a valid date of death.')
    .bail()
    .isAfter(EARLIEST_DATE)
    .withMessage('Please choose a valid date of death.')
    .custom((value) => isNotFuture(value, 'The date of death cannot be in the future.')),
  optionalText('placeOfDeath', 'place of death', 200),
  optionalText('causeOfDeath', 'cause of death', 300),
  optionalName('informantName', 'informant’s name'),
  optionalText('informantRelation', 'relationship to the informant', 100),
  optionalPhone('informantPhone', 'phone number for the informant'),
  optionalMemberRef('deceasedMemberId', 'family member'),
  documentIds,
];

export const nocRequestValidation = [
  body('type')
    .notEmpty()
    .withMessage('Please choose the certificate type.')
    .bail()
    .isIn(['common', 'nikah'])
    .withMessage('Please choose a valid certificate type.'),
  optionalRichText('purpose', 'purpose', 300),
  optionalText('purposeTitle', 'purpose', 150),
  optionalText('purposeTitleMl', 'purpose', 150),
  optionalRichText('purposeDescription', 'description', 1000),
  optionalText('remarks', 'remarks', 300),
  // Only read when type is 'nikah'; validated whenever present so a stray value
  // cannot be stored on a common NOC either.
  body('mahallMemberType')
    .optional({ values: 'falsy' })
    .isIn(['groom', 'bride'])
    .withMessage('Please choose whether the Mahallu member is the groom or the bride.'),
  optionalName('brideName', 'bride’s name'),
  optionalName('groomName', 'groom’s name'),
  optionalAge('brideAge', 'age for the bride'),
  optionalAge('groomAge', 'age for the groom'),
  body('nikahDate')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('Please choose a valid nikah date.')
    .bail()
    .isAfter(EARLIEST_DATE)
    .withMessage('Please choose a valid nikah date.'),
  optionalText('venue', 'venue', 200),
  optionalName('waliName', 'wali’s name'),
  optionalName('witness1', 'first witness’s name'),
  optionalName('witness2', 'second witness’s name'),
  body('mahrAmount')
    .optional({ values: 'falsy' })
    .isFloat({ min: 0, max: MAX_AMOUNT })
    .withMessage('Please enter a valid mahr amount.'),
  optionalText('mahrDescription', 'mahr details', 300),
  optionalMemberRef('subjectMemberId', 'family member'),
  documentIds,
];

/** `:type` and `:id` on resubmit and cancel. */
export const ownRegistrationParamValidation = [
  param('type')
    .isIn(['nikah', 'death', 'noc'])
    .withMessage('Please choose a valid registration type.'),
  param('id').isMongoId().withMessage("We couldn't find that registration. It may have been removed."),
];

/**
 * Resubmit carries whichever editable fields changed. The controller decides
 * which of them apply to the type; these keep every one of them in shape.
 */
export const resubmitRegistrationValidation = [
  ...ownRegistrationParamValidation,
  optionalName('groomName', 'groom’s name'),
  optionalName('groomNameMl', 'groom’s name'),
  optionalName('brideName', 'bride’s name'),
  optionalName('brideNameMl', 'bride’s name'),
  optionalAge('groomAge', 'age for the groom'),
  optionalAge('brideAge', 'age for the bride'),
  body('nikahDate')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('Please choose a valid nikah date.'),
  optionalText('venue', 'venue', 200),
  optionalName('waliName', 'wali’s name'),
  optionalName('witness1', 'first witness’s name'),
  optionalName('witness2', 'second witness’s name'),
  body('mahrAmount')
    .optional({ values: 'falsy' })
    .isFloat({ min: 0, max: MAX_AMOUNT })
    .withMessage('Please enter a valid mahr amount.'),
  optionalText('mahrDescription', 'mahr details', 300),
  body('deathDate')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('Please choose a valid date of death.')
    .custom((value) => isNotFuture(value, 'The date of death cannot be in the future.')),
  optionalText('placeOfDeath', 'place of death', 200),
  optionalText('causeOfDeath', 'cause of death', 300),
  optionalName('informantName', 'informant’s name'),
  optionalText('informantRelation', 'relationship to the informant', 100),
  optionalPhone('informantPhone', 'phone number for the informant'),
  optionalText('purposeTitle', 'purpose', 150),
  optionalText('purposeTitleMl', 'purpose', 150),
  optionalRichText('purposeDescription', 'description', 1000),
  optionalRichText('purpose', 'purpose', 300),
  optionalPhone('applicantPhone', 'phone number'),
  documentIds,
];

/**
 * POST /member-user/family-members - a Family Head describes a new person in their own family.
 * Only the person's details are read: the family, Mahallu, status and head flag come from the server.
 *
 * The web portal's form asks for the name in Malayalam, date of birth and phone, as the admin's form does.
 * They stay optional HERE because installed versions of the mobile app send this request without them.
 */
export const createFamilyMemberValidation = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Please enter the name.')
    .bail()
    .isLength({ min: 2, max: 100 })
    .withMessage('Please keep the name between 2 and 100 characters.'),
  body('nameMl')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 200 })
    .withMessage('Please keep the name in Malayalam to 200 characters or less.'),
  body('dateOfBirth')
    .optional({ values: 'falsy' })
    .isISO8601()
    .withMessage('Please choose a valid date of birth.')
    .bail()
    .custom((value: string) => new Date(value).getTime() <= Date.now())
    .withMessage('Date of birth cannot be in the future'),
  body('phone')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isStoredPhone)
    .withMessage((value: unknown) => phoneMessage(value)),
  // Required: Male + Female must add up to the member total.
  body('gender').trim().notEmpty().withMessage('Please choose the gender.'),
  validCategoryValue('gender', 'gender'),
  validCategoryValue('blood_group', 'bloodGroup'),
  validCategoryValue('marital_status', 'maritalStatus'),
  validCategoryValue('relationship', 'relationship'),
  body('relationshipOther')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('Please keep the relationship to 100 characters or less.'),
  body('marriageCount')
    .optional({ values: 'falsy' })
    .isInt({ min: 0, max: 20 })
    .withMessage('Please enter the number of marriages as a whole number.')
    .toInt(),
  body('healthStatus')
    .optional({ values: 'falsy' })
    .isIn(HEALTH_STATUSES)
    .withMessage('Please choose a valid health status.'),
  optionalText('healthNotes', 'health details', 500),
  optionalText('education', 'education', 150),
  optionalText('externalInstitution', 'institution name', 150),
  optionalText('occupation', 'occupation', 200),
  validCategoryValue('occupation_sector', 'occupationSector'),
  validCategoryValue('monthly_income_range', 'monthlyIncomeRange'),
  body('skills').optional({ values: 'falsy' }).isArray({ max: 30 }).withMessage('Please enter 30 skills or fewer.'),
  body('skills.*').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Please keep each skill to 100 characters or less.'),
];
