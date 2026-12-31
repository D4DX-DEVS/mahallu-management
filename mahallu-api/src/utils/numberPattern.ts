/**
 * Number patterns: how a Mahallu's receipt, voucher, certificate and id numbers are written.
 *
 * A pattern is literal text plus these parts:
 *   {SEQ}    the running number (1, 2, 3 ...)         {SEQ:4}  padded to 4 digits (0001)
 *   {YYYY}   year, 2026      {YY}  year, 26           {MM}     month, 01-12
 *   {FY}     financial year (April to March), 2026-27
 *   {CODE}   the Mahallu's code
 * e.g. `RCP/{FY}/{SEQ:4}` -> RCP/2026-27/0001.
 *
 * Dates are taken in India time, so a number issued just after midnight on 1 January (or 1 April)
 * already belongs to the new year.
 */

export type NumberReset = 'never' | 'yearly' | 'financial_year';
export const NUMBER_RESETS: readonly NumberReset[] = ['never', 'yearly', 'financial_year'];

export const MAX_PATTERN_LENGTH = 40;
/** The running number never needs more than 9 digits (it always fits a 32-bit int). */
export const MAX_SEQ = 999_999_999;

const TOKEN = /\{([A-Z]+)(?::(\d+))?\}/g;
const KNOWN = new Set(['SEQ', 'YYYY', 'YY', 'MM', 'FY', 'CODE']);
/** Text allowed between the parts. `/` is allowed only where `allowSlash` is set (not in certificates: they go in a URL). */
const LITERAL = /^[A-Za-z0-9\-_./]*$/;

export interface DateParts {
  yyyy: string;
  yy: string;
  mm: string;
  /** e.g. 2026-27 */
  fy: string;
  /** Calendar year the financial year starts in (2026 for 2026-27). */
  fyStart: number;
}

const IST_PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' });

export function dateParts(date: Date): DateParts {
  const parts = IST_PARTS.formatToParts(date);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const fyStart = month >= 4 ? year : year - 1;
  return {
    yyyy: String(year),
    yy: String(year % 100).padStart(2, '0'),
    mm: String(month).padStart(2, '0'),
    fy: `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`,
    fyStart,
  };
}

/** The Mahallu code as it may appear in a number: letters, digits and dashes only. */
export const codeForNumber = (code: unknown): string => String(code ?? '').replace(/[^A-Za-z0-9-]/g, '');

/** Which counter period a date falls in: '' (never restarts), '2026', or 'FY2026'. */
export function periodOf(reset: NumberReset, date: Date): string {
  const p = dateParts(date);
  if (reset === 'yearly') return p.yyyy;
  if (reset === 'financial_year') return `FY${p.fyStart}`;
  return '';
}

export interface PatternRules {
  /** The pattern must contain {CODE} (certificates: their numbers are unique across every Mahallu). */
  requireCode?: boolean;
  allowSlash?: boolean;
}

/**
 * Why a pattern cannot be used, in words a Mahallu admin understands; null when it is fine.
 * A restarting series must show its period in the number, or the restarted numbers would repeat old ones.
 */
export function patternProblem(pattern: unknown, reset: unknown, rules: PatternRules = {}): string | null {
  if (typeof pattern !== 'string' || pattern.trim() === '') return 'Please enter a pattern.';
  if (pattern !== pattern.trim()) return 'The pattern cannot start or end with a space.';
  if (pattern.length > MAX_PATTERN_LENGTH) return `Please keep the pattern to ${MAX_PATTERN_LENGTH} characters or less.`;
  if (!NUMBER_RESETS.includes(reset as NumberReset)) return 'Please choose when the numbering restarts.';

  let seqCount = 0;
  const used = new Set<string>();
  for (const match of pattern.matchAll(TOKEN)) {
    const [, name, width] = match;
    if (!KNOWN.has(name)) return `{${name}} is not a known part. Use {SEQ}, {YYYY}, {YY}, {MM}, {FY} or {CODE}.`;
    if (width !== undefined && name !== 'SEQ') return `{${name}} cannot take a width; only {SEQ} can, as in {SEQ:4}.`;
    if (name === 'SEQ') {
      seqCount++;
      if (width !== undefined && (Number(width) < 1 || Number(width) > 9)) return 'The {SEQ} width must be between 1 and 9, as in {SEQ:4}.';
    }
    used.add(name);
  }
  const literal = pattern.replace(TOKEN, '');
  if (/[{}]/.test(literal)) return 'Check the braces: every part is written like {SEQ} or {SEQ:4}.';
  if (seqCount === 0) return 'The pattern must contain {SEQ}, the running number.';
  if (seqCount > 1) return 'Use {SEQ} only once.';

  if (!LITERAL.test(literal)) {
    return rules.allowSlash
      ? 'Use only letters, digits and - _ . / between the parts.'
      : 'Use only letters, digits and - _ . between the parts.';
  }
  if (!rules.allowSlash && literal.includes('/')) return 'Certificate numbers go in the QR verification link, so they cannot contain /. Use - or . instead.';

  if (rules.requireCode && !used.has('CODE')) {
    return 'Certificate numbers must include {CODE}, your Mahallu code, so they never clash with another Mahallu\'s certificates.';
  }
  if (reset === 'yearly' && !used.has('YYYY') && !used.has('YY')) {
    return 'Numbering that restarts every year must show the year: add {YYYY} or {YY}.';
  }
  if (reset === 'financial_year' && !used.has('FY')) {
    return 'Numbering that restarts every financial year must show it: add {FY}.';
  }
  return null;
}

export interface PatternContext {
  date: Date;
  /** The Mahallu code (cleaned with codeForNumber). */
  code?: string;
}

/** The number written with `pattern` for running number `seq`. */
export function formatNumber(pattern: string, seq: number, ctx: PatternContext): string {
  const p = dateParts(ctx.date);
  return pattern.replace(TOKEN, (_, name: string, width?: string) => {
    switch (name) {
      case 'SEQ':
        return width ? String(seq).padStart(Number(width), '0') : String(seq);
      case 'YYYY':
        return p.yyyy;
      case 'YY':
        return p.yy;
      case 'MM':
        return p.mm;
      case 'FY':
        return p.fy;
      case 'CODE':
        return codeForNumber(ctx.code);
      default:
        return '';
    }
  });
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Matches numbers written with `pattern` in the counter period of `ctx.date`; group 1 is the running
 * number. The parts that define the period (the year for yearly numbering, {FY} for financial-year
 * numbering) are fixed to the current period; every other date part matches any value, because a
 * series that never restarts runs on across years. Used to continue a series from the numbers that
 * already exist.
 */
export function patternRegex(pattern: string, reset: NumberReset, ctx: PatternContext): RegExp {
  const p = dateParts(ctx.date);
  let source = '';
  let last = 0;
  for (const match of pattern.matchAll(TOKEN)) {
    source += escapeRegex(pattern.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
    switch (match[1]) {
      case 'SEQ':
        source += '(\\d{1,9})';
        break;
      case 'YYYY':
        source += reset === 'yearly' ? p.yyyy : '\\d{4}';
        break;
      case 'YY':
        source += reset === 'yearly' ? p.yy : '\\d{2}';
        break;
      case 'MM':
        source += '\\d{2}';
        break;
      case 'FY':
        source += reset === 'financial_year' ? escapeRegex(p.fy) : '\\d{4}-\\d{2}';
        break;
      case 'CODE':
        source += escapeRegex(codeForNumber(ctx.code));
        break;
    }
  }
  source += escapeRegex(pattern.slice(last));
  return new RegExp(`^${source}$`);
}
