import { z } from 'zod';
import { normalizePhone, phoneMessage } from '../../utils/phoneNumber.ts';

/*
 * The personal details every NEW member must have, besides the family, the name and the gender (memberGender.ts):
 * the name in Malayalam, the date of birth (the age is worked out from it) and a phone number. The API refuses a
 * new member without them, on POST /members and on the CSV import, so the forms ask for them up front. These
 * rules mirror the API; the API stays the authority. Editing an older member who lacks some of them is not
 * affected: EditMember keeps its own optional fields. The member portal's form asks a family head for the same
 * details, but the API does not insist on them there: installed versions of the mobile app do not send them.
 */

export const NAME_ML_REQUIRED_MESSAGE = 'Please enter the name in Malayalam.';
export const DOB_REQUIRED_MESSAGE = 'Please choose the date of birth.';
export const PHONE_REQUIRED_MESSAGE = 'Please enter the phone number.';

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' for a real calendar day, or undefined (no 31 February). */
const isoDay = (year: number, month: number, day: number): string | undefined => {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return `${year}-${pad(month)}-${pad(day)}`;
};

/** True when a 'YYYY-MM-DD' day is after today (by calendar day, as the API compares). */
const isFutureDay = (iso: string): boolean => {
  const [year, month, day] = iso.split('-').map(Number);
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return new Date(year, month - 1, day) > endOfToday;
};

export const requiredNameMlSchema = z
  .string({ required_error: NAME_ML_REQUIRED_MESSAGE })
  .trim()
  .min(1, NAME_ML_REQUIRED_MESSAGE)
  .max(200, 'Please keep the name to 200 characters or less.');

/** The date picker hands back 'YYYY-MM-DD'. */
export const requiredDateOfBirthSchema = z
  .string({ required_error: DOB_REQUIRED_MESSAGE })
  .min(1, DOB_REQUIRED_MESSAGE)
  .refine((value) => {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const iso = parts ? isoDay(Number(parts[1]), Number(parts[2]), Number(parts[3])) : undefined;
    return Boolean(iso) && !isFutureDay(iso!);
  }, 'Please choose a valid date of birth (not in the future).');

/** Need not be unique: a child can be recorded with a parent's number. */
export const requiredPhoneSchema = z
  .string({ required_error: PHONE_REQUIRED_MESSAGE })
  .min(1, PHONE_REQUIRED_MESSAGE)
  .refine((value) => normalizePhone(value) !== undefined, (value) => ({ message: phoneMessage(value) }))
  .transform((value) => normalizePhone(value) ?? value);

/**
 * One date-of-birth cell of a CSV import, as 'YYYY-MM-DD'. Takes 1992-02-25 and the way dates are usually typed
 * here, 25-02-1992, 25/02/1992 or 25.02.1992 (day first). A date that is not a real day, or lies in the future,
 * is an error; nothing is guessed.
 */
export const normalizeDateOfBirthCell = (raw: string): { value: string } | { error: string } => {
  const text = raw.trim();
  let iso: string | undefined;
  const yearFirst = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (yearFirst) iso = isoDay(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  else if (dayFirst) iso = isoDay(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  if (!iso) return { error: `Date of birth must be a real date like 25-02-1992 (found "${text}").` };
  if (isFutureDay(iso)) return { error: `Date of birth can't be in the future (found "${text}").` };
  return { value: iso };
};

export const PHONE_CELL_HINT = '10 digits. Outside India, + and the country code first: +971501234567.';

/** One phone cell of an import: ten digits for an Indian number, "+" and the country code for any other. */
export const normalizePhoneCell = (raw: string): { value: string } | { error: string } => {
  const value = normalizePhone(raw);
  if (value) return { value };
  return { error: `Phone must be 10 digits, or start with + and the country code (found "${raw.trim()}").` };
};
