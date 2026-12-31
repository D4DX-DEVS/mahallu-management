import { normalizePhone } from '../shared/phoneNumber';

/**
 * Phone-number helpers shared by every auth path.
 *
 * Accounts are saved in the stored form of shared/phoneNumber.ts ("9876543210", "+971501234567"), but older
 * ones hold an Indian number in other shapes ("919876543210", "+919876543210"). Matching is therefore done on
 * the canonical form, and a lookup by phone asks for every shape.
 */
export const getPhoneVariants = (input: string): string[] => {
  const variants = new Set<string>();
  const raw = (input || '').trim();

  if (raw) {
    variants.add(raw);
  }

  const phone = normalizePhone(raw);
  if (phone?.startsWith('+')) {
    // Never without its "+": those digits alone can be somebody's Indian number.
    variants.add(phone);
  } else if (phone) {
    variants.add(phone);
    variants.add(`91${phone}`);
    variants.add(`+91${phone}`);
  } else if (!raw.startsWith('+')) {
    const digits = raw.replace(/\D/g, '');
    if (digits) variants.add(digits);
  }

  return Array.from(variants);
};

/**
 * The comparable form of a phone: its stored form. Text that is not a full number compares by its last ten
 * digits (or all of them when shorter); one that claims a country code but is not a number matches nothing.
 */
export const canonicalPhone = (input: string | undefined | null): string => {
  const phone = normalizePhone(input);
  if (phone) return phone;
  if (String(input ?? '').trim().startsWith('+')) return '';
  const digits = String(input ?? '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

export const samePhone = (a: string | undefined | null, b: string | undefined | null): boolean => {
  const ca = canonicalPhone(a);
  const cb = canonicalPhone(b);
  return (ca.startsWith('+') || ca.length >= 10) && ca === cb;
};

/**
 * The form OTPs are filed under and WhatsApp messages are addressed to: "919876543210" for an Indian number,
 * "+971501234567" for any other. Undefined when the text is not a full phone number.
 */
export const deliveryPhone = (input: unknown): string | undefined => {
  const phone = normalizePhone(input);
  return phone && !phone.startsWith('+') ? `91${phone}` : phone;
};

/** `98******10` — enough to recognise a number in a log line, not to reuse it. */
export const maskPhone = (input: string | undefined | null): string => {
  const digits = String(input ?? '').replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `${digits.slice(0, 2)}${'*'.repeat(Math.max(digits.length - 4, 2))}${digits.slice(-2)}`;
};
