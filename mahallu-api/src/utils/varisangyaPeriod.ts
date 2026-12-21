import { round2 } from './money';

/*
 * Varisangya months.
 *
 * A payment may say which months it pays for (`periodFrom`..`periodTo`, 'YYYY-MM', both inclusive). That is
 * what makes advance payments (months after the payment month) and arrears (months before it) visible: the
 * money counts toward the months it covers, not toward the month it happened to be received in.
 *
 * Payments without a period (every payment recorded before periods existed, and member submissions that
 * leave it out) count toward the calendar year of their payment date, exactly as before.
 *
 * Months are Indian Standard Time months: a payment dated 1 Jan 00:30 IST is a January payment even though
 * it is still 31 December in UTC.
 */

export const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** A payment can cover at most five years of months in one go. */
export const MAX_PERIOD_MONTHS = 60;

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

export type Coverage = 'regular' | 'advance' | 'arrears' | 'mixed';
export const COVERAGES: readonly Coverage[] = ['regular', 'advance', 'arrears', 'mixed'];

/** 'YYYY-MM' -> months since year 0 (comparable, subtractable). */
export const monthIndex = (key: string): number => {
  const [y, m] = key.split('-').map(Number);
  return y * 12 + (m - 1);
};

export const monthKeyFromIndex = (index: number): string => {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
};

/** The IST month a moment falls in. */
export const monthKeyOf = (date: Date): string => {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
};

export const currentMonthKey = (now: Date = new Date()): string => monthKeyOf(now);

/** Number of months from..to, both inclusive (0 when to is before from). */
export const monthsInPeriod = (from: string, to: string): number => Math.max(0, monthIndex(to) - monthIndex(from) + 1);

/** The first and last instant of an IST calendar year, for paymentDate range queries. */
export const istYearRange = (year: number): { $gte: Date; $lt: Date } => ({
  $gte: new Date(Date.UTC(year, 0, 1) - IST_OFFSET_MS),
  $lt: new Date(Date.UTC(year + 1, 0, 1) - IST_OFFSET_MS),
});

/**
 * Regular: only the payment month. Advance: months after it. Arrears: months before it. Mixed: both
 * (for example a whole year paid in June).
 */
export const coverageOf = (periodFrom: string, periodTo: string, paymentDate: Date): Coverage => {
  const paid = monthIndex(monthKeyOf(paymentDate));
  const past = monthIndex(periodFrom) < paid;
  const future = monthIndex(periodTo) > paid;
  if (past && future) return 'mixed';
  if (past) return 'arrears';
  if (future) return 'advance';
  return 'regular';
};

export interface ParsedPeriod {
  periodFrom: string;
  periodTo: string;
  periodMonths: number;
}

/**
 * Both ends or neither. Null when neither was given; `{ error }` for a bad period.
 */
export const parsePeriod = (from: unknown, to: unknown): ParsedPeriod | null | { error: string } => {
  const blank = (v: unknown) => v === undefined || v === null || v === '';
  if (blank(from) && blank(to)) return null;
  if (blank(from) || blank(to)) return { error: 'Please choose both the first and the last month this payment covers.' };
  if (typeof from !== 'string' || typeof to !== 'string' || !MONTH_KEY_PATTERN.test(from) || !MONTH_KEY_PATTERN.test(to)) {
    return { error: 'Please choose valid months (YYYY-MM).' };
  }
  const months = monthsInPeriod(from, to);
  if (months < 1) return { error: 'The last month must be the same as or after the first month.' };
  if (months > MAX_PERIOD_MONTHS) return { error: `One payment can cover at most ${MAX_PERIOD_MONTHS} months.` };
  return { periodFrom: from, periodTo: to, periodMonths: months };
};

export interface PaymentLike {
  amount: number;
  paymentDate: Date | string;
  periodFrom?: string | null;
  periodTo?: string | null;
}

/**
 * The part of a payment that belongs to `year`.
 * With a period: the amount is spread evenly over its months and the months inside `year` are summed.
 * Without one: the whole amount belongs to the IST year of the payment date.
 */
export const amountForYear = (payment: PaymentLike, year: number): number => {
  const amount = Number(payment.amount) || 0;
  const { periodFrom, periodTo } = payment;
  if (periodFrom && periodTo && MONTH_KEY_PATTERN.test(periodFrom) && MONTH_KEY_PATTERN.test(periodTo)) {
    const total = monthsInPeriod(periodFrom, periodTo);
    if (total < 1) return 0;
    const start = Math.max(monthIndex(periodFrom), year * 12);
    const end = Math.min(monthIndex(periodTo), year * 12 + 11);
    const inside = Math.max(0, end - start + 1);
    return inside === total ? amount : (amount * inside) / total;
  }
  const paidKey = monthKeyOf(new Date(payment.paymentDate));
  return Number(paidKey.slice(0, 4)) === year ? amount : 0;
};

/**
 * The part of a payment that is for months AFTER `year` (money paid ahead into later years).
 * Only payments that say which months they cover can be ahead; an older payment belongs to its payment year.
 */
export const amountAfterYear = (payment: PaymentLike, year: number): number => {
  const { periodFrom, periodTo } = payment;
  if (!periodFrom || !periodTo || !MONTH_KEY_PATTERN.test(periodFrom) || !MONTH_KEY_PATTERN.test(periodTo)) return 0;
  const total = monthsInPeriod(periodFrom, periodTo);
  if (total < 1) return 0;
  const after = Math.max(0, monthIndex(periodTo) - Math.max(monthIndex(periodFrom), year * 12 + 12) + 1);
  return ((Number(payment.amount) || 0) * after) / total;
};

export interface YearStanding {
  /** Months billed so far in the year (0 for a future year, 12 for a past one). */
  monthsDue: number;
  expectedAmount: number;
  paidAmount: number;
  dueAmount: number;
  /** Paid beyond what is billed so far: money for months still to come, later years included while this one runs. */
  advanceAmount: number;
  /** Whole months the paid amount settles, counted from the first billed month of the year. */
  paidMonths: number;
  /**
   * Last month the paid amount settles ('YYYY-MM'), or null when not even one month is paid. While the year
   * runs, money paid ahead into later years carries it past December once the rest of this year is paid.
   */
  paidThrough: string | null;
}

/**
 * Where a payer stands for one year.
 * `startKey` is the first month that is billed at all (a person's own varisangya starts in the month the
 * admin set it up for); months before it are never due.
 * `paidAfter` is money for months after `year` (see amountAfterYear); it only counts while `year` has not ended.
 */
export const yearStanding = (
  monthlyAmount: number,
  year: number,
  paidAmount: number,
  opts: { now?: Date; startKey?: string; paidAfter?: number } = {}
): YearStanding => {
  const nowIndex = monthIndex(currentMonthKey(opts.now));
  const firstBilled = Math.max(year * 12, opts.startKey ? monthIndex(opts.startKey) : year * 12);
  const lastOfYear = year * 12 + 11;
  const lastBilled = Math.min(lastOfYear, nowIndex);
  const monthsDue = Math.max(0, lastBilled - firstBilled + 1);
  const billableMonths = Math.max(0, lastOfYear - firstBilled + 1);

  const paid = round2(paidAmount);
  const expectedAmount = round2(monthlyAmount * monthsDue);
  const paidMonths = monthlyAmount > 0 ? Math.min(Math.floor((paid + 0.005) / monthlyAmount), billableMonths) : 0;
  const ahead = lastOfYear >= nowIndex ? round2(opts.paidAfter || 0) : 0;

  let paidThrough = paidMonths > 0 ? monthKeyFromIndex(firstBilled + paidMonths - 1) : null;
  if (ahead > 0 && monthlyAmount > 0 && billableMonths > 0 && paidMonths === billableMonths) {
    const extraMonths = Math.floor((paid - monthlyAmount * billableMonths + ahead + 0.005) / monthlyAmount);
    if (extraMonths > 0) paidThrough = monthKeyFromIndex(lastOfYear + extraMonths);
  }

  return {
    monthsDue,
    expectedAmount,
    paidAmount: paid,
    dueAmount: round2(Math.max(0, expectedAmount - paid)),
    advanceAmount: round2(Math.max(0, paid - expectedAmount) + ahead),
    paidMonths,
    paidThrough,
  };
};
