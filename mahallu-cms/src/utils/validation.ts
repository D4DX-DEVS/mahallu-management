import type { FormEvent } from 'react';
import { z } from 'zod';
import { normalizePhone, phoneMessage } from './phoneNumber.ts';

/**
 * The rules a form applies, written once and shared by both kinds of form in
 * this app: the react-hook-form pages that take a zod schema, and the
 * `useState` pages that check on submit.
 *
 * Every limit here is the same number the API enforces
 * (`mahallu-api/src/validations/common.ts`). That is the point of the file. A
 * form that stops at 100 characters while the API stops at 200 is a hidden
 * inconsistency; a form that has no limit while the API has one is a submission
 * that fails only after the user has typed everything and pressed Save.
 *
 * Copy follows the same rules as the API's: say what is wrong, then what to do.
 */

/* ── the limits, shared with the API ───────────────────────────────────── */

export const LIMITS = {
  name: { min: 2, max: 100 },
  title: { min: 2, max: 200 },
  shortText: { max: 200 },
  notes: { max: 2000 },
  description: { max: 3000 },
  longText: { max: 5000 },
  search: { max: 100 },
  email: { max: 254 },
  password: { min: 6, max: 128 },
  amount: { min: 0, max: 100_000_000 },
  age: { min: 0, max: 120 },
  percent: { min: 0, max: 100 },
} as const;

/** A 6-digit Indian PIN/postal code. */
export const PIN_CODE_PATTERN = /^[0-9]{6}$/;

/**
 * A bank account number: digits only, any length. It is an identifier, not a
 * quantity, so it stays a string end to end - `0012345678` is a real account
 * number and must never pass through `Number(...)`.
 */
export const ACCOUNT_NUMBER_PATTERN = /^[0-9]+$/;

export const accountNumberMessage = (label = 'account number'): string =>
  `Please enter the ${label} using digits only.`;

/** A Mongo id as it reaches the client. */
export const ID_PATTERN = /^[a-fA-F0-9]{24}$/;

/** "2024" or "2024-25", the two shapes the API accepts. */
export const ACADEMIC_YEAR_PATTERN = /^\d{4}(-\d{2,4})?$/;

/**
 * Strips everything but digits from a value as the user types or pastes it.
 *
 * Used for phone/PIN-code style fields that must stay strings — a leading
 * zero (`0123456789`) is a real value, not a number with a dropped digit, so
 * this never runs the result through `Number(...)`. Pass `maxLength` to cap
 * the digit count as it's typed rather than only at submit time.
 */
export const sanitizeDigits = (value: string, maxLength?: number): string => {
  const digits = value.replace(/\D/g, '');
  return typeof maxLength === 'number' ? digits.slice(0, maxLength) : digits;
};

/**
 * Cleans up an amount/currency text input as the user types.
 *
 * A controlled `type="number"` field whose state defaults to `0` shows a
 * literal "0" before the user has typed anything; typing "1" after it (the
 * cursor lands after the existing digit, not before it) produced "01", and
 * typing "1000" produced "01000". This strips stray characters, collapses a
 * second decimal point, and drops a leading zero that isn't followed by a
 * decimal point — so "0" + "1" sanitizes back down to "1", but "0.5" is left
 * alone. The state this feeds should default to `''`, not `0`, so the field
 * starts empty rather than showing a zero to begin with.
 */
export const sanitizeAmountInput = (value: string): string => {
  let cleaned = value.replace(/[^0-9.]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  }
  if (cleaned.length > 1 && cleaned[0] === '0' && cleaned[1] !== '.') {
    cleaned = cleaned.replace(/^0+/, '') || '0';
  }
  return cleaned;
};

/**
 * Input props for a digits-only identifier field (an account number).
 *
 * Typing or pasting a character that is not a digit is refused outright - it is
 * never quietly stripped into some other number - and `onReject` is called so
 * the form can say why. `inputMode` brings up the numeric keypad on a phone
 * without `type="number"`, which would drop leading zeros and allow `e`/`.`.
 * Anything that still gets in (autofill, drag and drop) is caught by the
 * field's `digits` rule on change and on submit.
 */
export const digitsOnlyInputProps = (onReject: () => void) => ({
  inputMode: 'numeric' as const,
  autoComplete: 'off',
  onBeforeInput: (event: FormEvent<HTMLInputElement>) => {
    const data = (event as unknown as { data?: string | null }).data;
    if (data && /[^0-9]/.test(data)) {
      event.preventDefault();
      onReject();
    }
  },
});

const EARLIEST_DATE = new Date('1900-01-01');

/* ── zod pieces, for the react-hook-form pages ─────────────────────────── */

/** A phone number of any country, handed on in its stored form (utils/phoneNumber.ts), as the API takes it. */
export const phoneSchema = z
  .string({ required_error: phoneMessage('') })
  .refine((value) => normalizePhone(value) !== undefined, (value) => ({ message: phoneMessage(value) }))
  .transform((value) => normalizePhone(value) ?? value);

export const optionalPhoneSchema = z
  .string()
  .optional()
  .refine((value) => !value || normalizePhone(value) !== undefined, (value) => ({ message: phoneMessage(value) }))
  .transform((value) => normalizePhone(value) ?? value);

/** Optional, but when present it must be digits only. Kept as a string. */
export const optionalAccountNumberSchema = (max = LIMITS.shortText.max) =>
  z
    .string()
    .optional()
    .refine((value) => !value || ACCOUNT_NUMBER_PATTERN.test(value.trim()), {
      message: accountNumberMessage(),
    })
    .refine((value) => !value || value.trim().length <= max, {
      message: `Please keep the account number to ${max} characters or less.`,
    });

export const pinCodeSchema = z
  .string()
  .regex(PIN_CODE_PATTERN, 'Please enter a 6-digit PIN code.');

export const optionalPinCodeSchema = z
  .string()
  .optional()
  .refine((value) => !value || PIN_CODE_PATTERN.test(value), {
    message: 'Please enter a 6-digit PIN code.',
  });

export const emailSchema = z
  .string()
  .max(LIMITS.email.max, 'Please enter a shorter email address.')
  .email('Please enter a valid email address.')
  .optional()
  .or(z.literal(''));

/** A required line of text. Trims first, so spaces alone are not an answer. */
export const requiredString = (label = 'this field', max = LIMITS.shortText.max) =>
  z
    .string()
    .trim()
    .min(1, `Please enter the ${label}.`)
    .max(max, `Please keep the ${label} to ${max} characters or less.`);

/** A person's or record's name — the API's 2-to-100 rule. */
export const nameSchema = (label = 'name') =>
  z
    .string()
    .trim()
    .min(1, `Please enter the ${label}.`)
    .min(LIMITS.name.min, `Please keep the ${label} between ${LIMITS.name.min} and ${LIMITS.name.max} characters.`)
    .max(LIMITS.name.max, `Please keep the ${label} between ${LIMITS.name.min} and ${LIMITS.name.max} characters.`);

export const optionalString = (label = 'this field', max = LIMITS.shortText.max) =>
  z
    .string()
    .max(max, `Please keep the ${label} to ${max} characters or less.`)
    .optional()
    .or(z.literal(''));

/**
 * A number typed into a text input.
 *
 * An empty box is `''`, which `Number('')` turns into `0` — how a blank amount
 * became a zero-rupee record. Blank stays blank here; only a real number passes.
 */
export const numberFromInput = (
  label: string,
  { min = 0, max = LIMITS.amount.max, required = false }: { min?: number; max?: number; required?: boolean } = {}
) =>
  z.preprocess(
    (value) => {
      if (value === '' || value === null || value === undefined) return undefined;
      const parsed = typeof value === 'string' ? Number(value.trim()) : value;
      return Number.isFinite(parsed) ? parsed : Number.NaN;
    },
    required
      ? z
          .number({ invalid_type_error: `Please enter a valid ${label}.`, required_error: `Please enter the ${label}.` })
          .min(min, `Please enter a valid ${label}.`)
          .max(max, `Please enter a valid ${label}.`)
      : z
          .number({ invalid_type_error: `Please enter a valid ${label}.` })
          .min(min, `Please enter a valid ${label}.`)
          .max(max, `Please enter a valid ${label}.`)
          .optional()
  );

/* ── plain checks, for the pages that validate on submit ───────────────── */

/** One message per field, in the order the fields were declared. */
export type FieldErrors = Record<string, string>;

export interface FieldRule {
  /** Shown in the message: "Please enter the amount." */
  label: string;
  required?: boolean;
  min?: number;
  max?: number;
  /** Text length bounds, for string fields. */
  minLength?: number;
  maxLength?: number;
  type?: 'text' | 'number' | 'integer' | 'digits' | 'phone' | 'pinCode' | 'email' | 'date' | 'id' | 'academicYear';
  /** Values a select is allowed to hold. */
  oneOf?: readonly string[];
  /** Refuse a date later than today — a date of birth, a payment date. */
  noFuture?: boolean;
  /** Name of the field this one must not fall before. */
  notBefore?: string;
  notBeforeLabel?: string;
  /** Anything the rules above cannot express. Return a message to fail. */
  custom?: (value: unknown, values: Record<string, unknown>) => string | undefined;
}

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** The one check for a single field. Returns a message, or `undefined` when fine. */
export function checkField(
  value: unknown,
  rule: FieldRule,
  values: Record<string, unknown> = {}
): string | undefined {
  const { label } = rule;

  if (isBlank(value)) {
    if (rule.required) {
      const choosing = rule.type === 'id' || rule.oneOf;
      return choosing ? `Please choose the ${label}.` : `Please enter the ${label}.`;
    }
    return rule.custom?.(value, values);
  }

  const text = typeof value === 'string' ? value.trim() : value;

  switch (rule.type) {
    case 'phone':
      if (!normalizePhone(text)) return phoneMessage(text, label);
      break;

    case 'digits':
      if (!ACCOUNT_NUMBER_PATTERN.test(String(text))) return accountNumberMessage(label);
      if (rule.maxLength !== undefined && String(text).length > rule.maxLength) {
        return `Please keep the ${label} to ${rule.maxLength} characters or less.`;
      }
      break;

    case 'pinCode':
      if (!PIN_CODE_PATTERN.test(String(text))) return `Please enter a 6-digit ${label}.`;
      break;

    case 'email': {
      const address = String(text);
      if (address.length > LIMITS.email.max) return `Please enter a shorter ${label}.`;
      // Deliberately close to the API's rule: one @, something either side, a dot in the domain.
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) return `Please enter a valid ${label}.`;
      break;
    }

    case 'id':
      if (!ID_PATTERN.test(String(text))) return `Please choose a valid ${label}.`;
      break;

    case 'academicYear':
      if (!ACADEMIC_YEAR_PATTERN.test(String(text))) {
        return 'Please enter the academic year as 2024 or 2024-25.';
      }
      break;

    case 'number':
    case 'integer': {
      const parsed = Number(text);
      if (!Number.isFinite(parsed)) return `Please enter a valid ${label}.`;
      if (rule.type === 'integer' && !Number.isInteger(parsed)) {
        return `Please enter a whole number for the ${label}.`;
      }
      if (rule.min !== undefined && parsed < rule.min) return `Please enter a valid ${label}.`;
      const max = rule.max ?? LIMITS.amount.max;
      if (parsed > max) return `Please enter a valid ${label}.`;
      break;
    }

    case 'date': {
      const date = new Date(String(text));
      if (Number.isNaN(date.getTime())) return `Please choose a valid ${label}.`;
      if (date < EARLIEST_DATE) return `Please choose a valid ${label}.`;
      if (rule.noFuture) {
        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);
        if (date > endOfToday) return `The ${label} cannot be in the future.`;
      }
      if (rule.notBefore) {
        const other = values[rule.notBefore];
        if (!isBlank(other)) {
          const start = new Date(String(other));
          if (!Number.isNaN(start.getTime()) && date < start) {
            return `The ${label} cannot be before the ${rule.notBeforeLabel ?? 'start date'}.`;
          }
        }
      }
      break;
    }

    default: {
      const length = String(text).length;
      const minLength = rule.minLength ?? 0;
      const maxLength = rule.maxLength ?? LIMITS.shortText.max;
      if (length < minLength) {
        return `Please keep the ${label} between ${minLength} and ${maxLength} characters.`;
      }
      if (length > maxLength) {
        return `Please keep the ${label} to ${maxLength} characters or less.`;
      }
    }
  }

  if (rule.oneOf && !rule.oneOf.includes(String(text))) {
    return `Please choose a valid ${label}.`;
  }

  return rule.custom?.(text, values);
}

/**
 * Checks a whole form and returns a message per failing field.
 *
 * Use it in a submit handler:
 *
 *   const errors = validateForm(form, RULES);
 *   if (hasErrors(errors)) { setErrors(errors); return; }
 */
export function validateForm<T extends Record<string, unknown>>(
  values: T,
  rules: Partial<Record<keyof T & string, FieldRule>>
): FieldErrors {
  const errors: FieldErrors = {};
  for (const [field, rule] of Object.entries(rules) as [string, FieldRule][]) {
    const message = checkField(values[field], rule, values);
    if (message) errors[field] = message;
  }
  return errors;
}

export const hasErrors = (errors: FieldErrors): boolean => Object.keys(errors).length > 0;

/** The first message, for a form that shows one banner rather than per-field text. */
export const firstError = (errors: FieldErrors): string | null =>
  Object.values(errors)[0] ?? null;

/**
 * Trims strings and drops blanks before sending.
 *
 * A cleared field should reach the API as absent, not as `''` — an empty string
 * is a value, and on an update it overwrites what was there.
 */
export function cleanPayload<T extends Record<string, unknown>>(values: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '') continue;
      out[key] = trimmed;
      continue;
    }
    out[key] = value;
  }
  return out as Partial<T>;
}

/* -- uploaded files ---------------------------------------------------- */

/** What each upload point accepts, matching the API's multer filters. */
export const UPLOAD_LIMITS = {
  image: {
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    maxBytes: 5 * 1024 * 1024,
    describe: 'a JPEG, PNG, WebP or GIF image',
  },
  document: {
    types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    maxBytes: 10 * 1024 * 1024,
    describe: 'a PDF, JPEG, PNG or WebP file',
  },
} as const;

/**
 * Checks a chosen file before it is uploaded, and returns a message when it
 * cannot be. The API refuses the same file, but only after it has been sent -
 * which on a phone is a long wait to be told the wrong thing was picked.
 */
export function checkUploadedFile(
  file: File | null | undefined,
  kind: keyof typeof UPLOAD_LIMITS
): string | undefined {
  if (!file) return 'Please choose a file to upload.';

  const limit = UPLOAD_LIMITS[kind];
  const mb = Math.round(limit.maxBytes / (1024 * 1024));

  if (file.size === 0) return 'That file is empty. Please choose another one.';
  if (file.size > limit.maxBytes) {
    return `That file is too large. Please choose a file under ${mb} MB.`;
  }
  if (!(limit.types as readonly string[]).includes(file.type)) {
    return `That file type isn’t supported. Please choose ${limit.describe}.`;
  }
  return undefined;
}
