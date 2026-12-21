/*
 * Varisangya months, CMS side (mirrors mahallu-api/src/utils/varisangyaPeriod.ts).
 *
 * A payment may say which months it pays for: periodFrom..periodTo, 'YYYY-MM', both inclusive. Months
 * after the payment month make it an ADVANCE payment, months before it ARREARS, both MIXED.
 */
import type { VarisangyaCoverage } from '@/services/collectibleService';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_PERIOD_MONTHS = 60;

export const monthIndex = (key: string): number => {
  const [y, m] = key.split('-').map(Number);
  return y * 12 + (m - 1);
};

export const monthKeyFromIndex = (index: number): string =>
  `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;

/** 'YYYY-MM' of a local date or a 'YYYY-MM-DD' string (the date input's value). */
export const monthKeyOfDate = (value: string | Date): string => {
  if (typeof value === 'string' && /^\d{4}-\d{2}/.test(value)) return value.slice(0, 7);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return currentMonthKey();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const currentMonthKey = (): string => monthKeyOfDate(new Date());

export const monthsInPeriod = (from?: string, to?: string): number =>
  from && to && MONTH_KEY_PATTERN.test(from) && MONTH_KEY_PATTERN.test(to) ? Math.max(0, monthIndex(to) - monthIndex(from) + 1) : 0;

export const addMonths = (key: string, n: number): string => monthKeyFromIndex(monthIndex(key) + n);

export const monthLabel = (key?: string | null): string => {
  if (!key || !MONTH_KEY_PATTERN.test(key)) return '—';
  return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
};

/** 'Mar 2026', or 'Jan 2026 – Dec 2026 (12 months)'. Empty for a payment without months. */
export const periodLabel = (from?: string | null, to?: string | null, withCount = true): string => {
  if (!from || !to) return '';
  if (from === to) return monthLabel(from);
  const count = monthsInPeriod(from, to);
  return `${monthLabel(from)} – ${monthLabel(to)}${withCount ? ` (${count} months)` : ''}`;
};

export const coverageOf = (from: string, to: string, paymentDate: string): VarisangyaCoverage => {
  const paid = monthIndex(monthKeyOfDate(paymentDate));
  const past = monthIndex(from) < paid;
  const future = monthIndex(to) > paid;
  if (past && future) return 'mixed';
  if (past) return 'arrears';
  if (future) return 'advance';
  return 'regular';
};

export const COVERAGE_LABELS: Record<VarisangyaCoverage, string> = {
  regular: 'Regular',
  advance: 'Advance',
  arrears: 'Arrears',
  mixed: 'Arrears + advance',
};

/** Badge classes per coverage (light and dark). */
export const COVERAGE_CLASSES: Record<VarisangyaCoverage, string> = {
  regular: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  advance: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  arrears: 'bg-amber-50 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  mixed: 'bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
};

/** Validation message for a from/to pair, or null when it is fine (both blank is fine too). */
export const periodError = (from?: string, to?: string): string | null => {
  if (!from && !to) return null;
  if (!from || !to) return 'Please choose both the first and the last month.';
  if (!MONTH_KEY_PATTERN.test(from) || !MONTH_KEY_PATTERN.test(to)) return 'Please choose valid months.';
  const n = monthsInPeriod(from, to);
  if (n < 1) return 'The last month must be the same as or after the first month.';
  if (n > MAX_PERIOD_MONTHS) return `One payment can cover at most ${MAX_PERIOD_MONTHS} months.`;
  return null;
};
