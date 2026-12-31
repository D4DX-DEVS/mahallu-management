import mongoose from 'mongoose';
import Counter from '../models/Counter';
import Tenant from '../models/Tenant';
import { Varisangya, Zakat } from '../models/Collectible';
import Certificate from '../models/Certificate';
import Family from '../models/Family';
import { CounsellingCase, DisputeCase, InheritanceCase } from '../models/Counselling';
import { PettyCashTransaction } from '../models/PettyCash';
import { ZakatDistribution } from '../models/Zakat';
import SalaryPayment from '../models/SalaryPayment';
import { LedgerItem } from '../models/MasterAccount';
import { isDuplicateKeyError, maxNumericSuffix, nextSequence } from '../utils/idCounter';
import { UserFacingError } from '../utils/userMessages';
import {
  MAX_SEQ,
  NumberReset,
  PatternRules,
  codeForNumber,
  formatNumber,
  patternProblem,
  patternRegex,
  periodOf,
} from '../utils/numberPattern';

/**
 * Every auto-numbered series (receipts, vouchers, certificates, family ids, case numbers) and the
 * format each Mahallu chose for it.
 *
 * A Mahallu's own formats live in `tenant.settings.numbering[seriesId] = { pattern, reset }`; a series
 * without one uses its default below, which writes numbers exactly as they were written before this
 * existed and keeps the same counter, so nothing changes for a Mahallu that never touches the setting.
 *
 * Counters (`counters` collection, advanced only atomically, see utils/idCounter.ts):
 *   - one per series per Mahallu, e.g. `receipt:varisangya:<tenantId>`; a series that restarts each
 *     year or financial year gets one per period (`...:2026`, `...:FY2026`);
 *   - a custom format that never restarts keeps the series' existing counter, so changing the pattern
 *     continues the numbering (14023 -> VR-14024) unless the admin sets another next number;
 *   - a counter used for the first time starts after the highest number already written in that
 *     format (and period), so existing numbers are continued, never reissued.
 * A number already in use (typed by hand, imported) is never handed out: the counter jumps past it.
 */

export type NumberingSeriesId =
  | 'varisangya_receipt'
  | 'zakat_receipt'
  | 'petty_cash_voucher'
  | 'zakat_distribution_voucher'
  | 'salary_voucher'
  | 'ledger_voucher'
  | 'nikah_certificate'
  | 'death_certificate'
  | 'noc_certificate'
  | 'family_id'
  | 'counselling_case'
  | 'dispute_case'
  | 'inheritance_case';

export type NumberingGroup = 'receipts' | 'vouchers' | 'certificates' | 'records';

interface SeriesDef {
  id: NumberingSeriesId;
  label: string;
  group: NumberingGroup;
  /** Where the number appears, for the settings screen. */
  hint: string;
  defaultPattern: string;
  defaultReset: NumberReset;
  rules: PatternRules;
  model: () => any;
  field: string;
  /** Numbers must be unique across every Mahallu (certificates: the public verify link has no Mahallu in it). */
  global?: boolean;
  /** Counter key before the period suffix. */
  keyBase: (tenantId: string, custom: boolean) => string;
  /** The default format never starts below this (receipts have always started after 14000). */
  defaultFloor?: number;
}

const tenantKey = (prefix: string) => (tenantId: string) => `${prefix}:${tenantId}`;
const certificateKey = (type: string) => (tenantId: string, custom: boolean) =>
  // The default format keeps the shared, cross-Mahallu counter it always used (cert:nikah:2026).
  custom ? `cert:${type}:${tenantId}` : `cert:${type}`;

const RECEIPT_START = 14000;

const SERIES: SeriesDef[] = [
  {
    id: 'varisangya_receipt',
    label: 'Varisangya receipt',
    group: 'receipts',
    hint: 'Printed on varisangya receipts.',
    defaultPattern: '{SEQ}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => Varisangya,
    field: 'receiptNo',
    keyBase: tenantKey('receipt:varisangya'),
    defaultFloor: RECEIPT_START,
  },
  {
    id: 'zakat_receipt',
    label: 'Zakat receipt',
    group: 'receipts',
    hint: 'Printed on zakat collection receipts.',
    defaultPattern: '{SEQ}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => Zakat,
    field: 'receiptNo',
    keyBase: tenantKey('receipt:zakat'),
    defaultFloor: RECEIPT_START,
  },
  {
    id: 'petty_cash_voucher',
    label: 'Petty cash voucher',
    group: 'vouchers',
    hint: 'Given to every petty cash expense.',
    defaultPattern: 'PC-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => PettyCashTransaction,
    field: 'voucherNo',
    keyBase: tenantKey('voucher:petty_cash'),
  },
  {
    id: 'zakat_distribution_voucher',
    label: 'Zakat distribution voucher',
    group: 'vouchers',
    hint: 'Given to every zakat distribution.',
    defaultPattern: 'ZD-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => ZakatDistribution,
    field: 'voucherNo',
    keyBase: tenantKey('voucher:zakat_distribution'),
  },
  {
    id: 'salary_voucher',
    label: 'Salary voucher',
    group: 'vouchers',
    hint: 'Given to every salary payment.',
    defaultPattern: 'SAL-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => SalaryPayment,
    field: 'voucherNo',
    keyBase: tenantKey('voucher:salary'),
  },
  {
    id: 'ledger_voucher',
    label: 'Ledger entry voucher',
    group: 'vouchers',
    hint: 'Given to every income or expense entered by hand in a ledger.',
    defaultPattern: 'LV-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => LedgerItem,
    field: 'voucherNo',
    keyBase: tenantKey('voucher:ledger'),
  },
  {
    id: 'nikah_certificate',
    label: 'Nikah certificate',
    group: 'certificates',
    hint: 'Printed on nikah certificates and in their QR verification link.',
    defaultPattern: 'NK-{YYYY}-{SEQ:4}',
    defaultReset: 'yearly',
    rules: { requireCode: true },
    model: () => Certificate,
    field: 'certificateNo',
    global: true,
    keyBase: certificateKey('nikah'),
  },
  {
    id: 'death_certificate',
    label: 'Death certificate',
    group: 'certificates',
    hint: 'Printed on death certificates and in their QR verification link.',
    defaultPattern: 'DT-{YYYY}-{SEQ:4}',
    defaultReset: 'yearly',
    rules: { requireCode: true },
    model: () => Certificate,
    field: 'certificateNo',
    global: true,
    keyBase: certificateKey('death'),
  },
  {
    id: 'noc_certificate',
    label: 'No objection certificate',
    group: 'certificates',
    hint: 'Printed on NOCs and in their QR verification link.',
    defaultPattern: 'NC-{YYYY}-{SEQ:4}',
    defaultReset: 'yearly',
    rules: { requireCode: true },
    model: () => Certificate,
    field: 'certificateNo',
    global: true,
    keyBase: certificateKey('noc'),
  },
  {
    id: 'family_id',
    label: 'Family ID',
    group: 'records',
    hint: 'Given to every new family. Member IDs follow it (FID12-1, FID12-2).',
    defaultPattern: 'FID{SEQ}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => Family,
    field: 'mahallId',
    keyBase: tenantKey('family'),
  },
  {
    id: 'counselling_case',
    label: 'Counselling case',
    group: 'records',
    hint: 'Given to every counselling case.',
    defaultPattern: 'CNS-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => CounsellingCase,
    field: 'caseNo',
    keyBase: tenantKey('case:CNS'),
  },
  {
    id: 'dispute_case',
    label: 'Dispute case',
    group: 'records',
    hint: 'Given to every dispute (mediation) case.',
    defaultPattern: 'MSL-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => DisputeCase,
    field: 'caseNo',
    keyBase: tenantKey('case:MSL'),
  },
  {
    id: 'inheritance_case',
    label: 'Inheritance case',
    group: 'records',
    hint: 'Given to every inheritance case.',
    defaultPattern: 'INH-{SEQ:4}',
    defaultReset: 'never',
    rules: { allowSlash: true },
    model: () => InheritanceCase,
    field: 'caseNo',
    keyBase: tenantKey('case:INH'),
  },
];

const BY_ID = new Map<string, SeriesDef>(SERIES.map((s) => [s.id, s]));

export const NUMBERING_SERIES_IDS = SERIES.map((s) => s.id);
export const isNumberingSeries = (value: unknown): value is NumberingSeriesId => typeof value === 'string' && BY_ID.has(value);

const seriesDef = (id: NumberingSeriesId): SeriesDef => {
  const def = BY_ID.get(id);
  if (!def) throw new Error(`Unknown numbering series ${id}`);
  return def;
};

/** What a tenant lookup needs to carry. A caller that already loaded the tenant may pass it in. */
export type NumberingTenant = { code?: string; settings?: { numbering?: Record<string, any> } } | null | undefined;

export interface NumberFormat {
  def: SeriesDef;
  tenantId: string;
  pattern: string;
  reset: NumberReset;
  custom: boolean;
  code: string;
}

const loadTenant = async (tenantId: string): Promise<NumberingTenant> =>
  (await Tenant.findById(tenantId).select('code settings.numbering')) as any;

const ownFormatOf = (tenant: NumberingTenant, def: SeriesDef): { pattern: string; reset: NumberReset } | null => {
  const own = tenant?.settings?.numbering?.[def.id];
  if (!own || typeof own !== 'object') return null;
  // Formats are checked when saved; one edited by hand in the database is ignored rather than used broken.
  if (patternProblem(own.pattern, own.reset, def.rules)) {
    console.warn(`[numbering] ignoring an invalid ${def.id} format for tenant ${String((tenant as any)?._id ?? '')}`);
    return null;
  }
  return { pattern: own.pattern, reset: own.reset };
};

const toFormat = (def: SeriesDef, tenantId: string, tenant: NumberingTenant, own: { pattern: string; reset: NumberReset } | null): NumberFormat => ({
  def,
  tenantId: String(tenantId),
  pattern: own?.pattern ?? def.defaultPattern,
  reset: own?.reset ?? def.defaultReset,
  custom: !!own,
  code: codeForNumber(tenant?.code),
});

/** The format a Mahallu uses for a series right now. */
export async function resolveFormat(seriesId: NumberingSeriesId, tenantId: string, tenant?: NumberingTenant): Promise<NumberFormat> {
  const def = seriesDef(seriesId);
  const t = tenant !== undefined ? tenant : await loadTenant(String(tenantId));
  return toFormat(def, tenantId, t, ownFormatOf(t, def));
}

const counterKey = (fmt: NumberFormat, now: Date): string => {
  const period = periodOf(fmt.reset, now);
  const base = fmt.def.keyBase(fmt.tenantId, fmt.custom);
  return period ? `${base}:${period}` : base;
};

const scopeOf = (fmt: NumberFormat): Record<string, unknown> =>
  fmt.def.global ? {} : { tenantId: new mongoose.Types.ObjectId(fmt.tenantId) };

/** Highest running number already written in this format and period (0 when none). */
const highestUsed = (fmt: NumberFormat, now: Date): Promise<number> =>
  maxNumericSuffix(fmt.def.model(), scopeOf(fmt), fmt.def.field, patternRegex(fmt.pattern, fmt.reset, { date: now, code: fmt.code }));

/** Where a counter used for the first time starts (the number before the first one it hands out). */
const seedOf = (fmt: NumberFormat, now: Date) => async (): Promise<number> => {
  const used = await highestUsed(fmt, now);
  const floor = !fmt.custom && fmt.def.defaultFloor ? fmt.def.defaultFloor : 0;
  return Math.max(used, floor);
};

const isTaken = async (fmt: NumberFormat, value: string | string[]): Promise<boolean> =>
  !!(await fmt.def.model().exists({ ...scopeOf(fmt), [fmt.def.field]: Array.isArray(value) ? { $in: value } : value }));

/** Move the counter past every number already used (it never moves back). */
const catchUp = async (key: string, seed: () => Promise<number>): Promise<void> => {
  const highest = await seed();
  await Counter.findOneAndUpdate({ _id: key, seq: { $lt: highest } }, { $set: { seq: highest } });
};

const MAX_ATTEMPTS = 10;

export interface AllocateOptions {
  now?: Date;
  /** The tenant, when the caller already has it (must carry `code` and `settings.numbering`). */
  tenant?: NumberingTenant;
}

/** The next number of a series for this Mahallu, reserved for the caller and not in use. */
export async function allocateNumber(seriesId: NumberingSeriesId, tenantId: string, options: AllocateOptions = {}): Promise<string> {
  const now = options.now ?? new Date();
  const fmt = await resolveFormat(seriesId, tenantId, options.tenant);
  const key = counterKey(fmt, now);
  const seed = seedOf(fmt, now);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const n = await nextSequence(key, { seed });
    const candidate = formatNumber(fmt.pattern, n, { date: now, code: fmt.code });
    if (!(await isTaken(fmt, candidate))) return candidate;
    await catchUp(key, seed);
  }
  throw new UserFacingError("We couldn't assign a number just now. Please try again.", 503);
}

/**
 * Take the next number and run `build(number)` (typically a save). When the database reports the
 * number as taken (unique index on the series field) the next number is used instead.
 */
export async function createWithNumber<T>(
  seriesId: NumberingSeriesId,
  tenantId: string,
  build: (number: string) => Promise<T>,
  options: AllocateOptions = {}
): Promise<T> {
  const { field } = seriesDef(seriesId);
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    const number = await allocateNumber(seriesId, tenantId, options);
    try {
      return await build(number);
    } catch (err) {
      if (!isDuplicateKeyError(err, field)) throw err;
      last = err;
    }
  }
  throw last;
}

/** `count` consecutive numbers none of which is in use (bulk import). */
export async function reserveNumbers(
  seriesId: NumberingSeriesId,
  tenantId: string,
  count: number,
  options: AllocateOptions = {}
): Promise<string[]> {
  if (count <= 0) return [];
  const now = options.now ?? new Date();
  const fmt = await resolveFormat(seriesId, tenantId, options.tenant);
  const key = counterKey(fmt, now);
  const seed = seedOf(fmt, now);
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await nextSequence(key, { seed, by: count });
    const numbers = Array.from({ length: count }, (_, i) => formatNumber(fmt.pattern, last - count + 1 + i, { date: now, code: fmt.code }));
    if (!(await isTaken(fmt, numbers))) return numbers;
    await catchUp(key, seed);
  }
  throw new UserFacingError("We couldn't assign the numbers just now. Please try again.", 503);
}

/** The running number the next allocation will most likely use. Informational: nothing is reserved. */
const nextRunningNumber = async (fmt: NumberFormat, now: Date): Promise<number> => {
  const counter: any = await Counter.findById(counterKey(fmt, now)).lean();
  if (counter && typeof counter.seq === 'number') return counter.seq + 1;
  return (await seedOf(fmt, now)()) + 1;
};

/** The number the next allocation will most likely get (e.g. "Next receipt no." on a form). Read-only. */
export async function peekNextNumber(seriesId: NumberingSeriesId, tenantId: string, options: AllocateOptions = {}): Promise<string> {
  const now = options.now ?? new Date();
  const fmt = await resolveFormat(seriesId, tenantId, options.tenant);
  return formatNumber(fmt.pattern, await nextRunningNumber(fmt, now), { date: now, code: fmt.code });
}

// ---------------------------------------------------------------- settings screen

export interface SeriesState {
  id: NumberingSeriesId;
  label: string;
  group: NumberingGroup;
  hint: string;
  defaultPattern: string;
  defaultReset: NumberReset;
  requiresCode: boolean;
  allowSlash: boolean;
  pattern: string;
  reset: NumberReset;
  custom: boolean;
  next: number;
  nextFormatted: string;
}

const stateOf = async (fmt: NumberFormat, now: Date): Promise<SeriesState> => {
  const next = await nextRunningNumber(fmt, now);
  return {
    id: fmt.def.id,
    label: fmt.def.label,
    group: fmt.def.group,
    hint: fmt.def.hint,
    defaultPattern: fmt.def.defaultPattern,
    defaultReset: fmt.def.defaultReset,
    requiresCode: !!fmt.def.rules.requireCode,
    allowSlash: !!fmt.def.rules.allowSlash,
    pattern: fmt.pattern,
    reset: fmt.reset,
    custom: fmt.custom,
    next,
    nextFormatted: formatNumber(fmt.pattern, next, { date: now, code: fmt.code }),
  };
};

const requireTenant = async (tenantId: string): Promise<NonNullable<NumberingTenant>> => {
  const tenant = await loadTenant(tenantId);
  if (!tenant) throw new UserFacingError("We couldn't find that Mahallu. It may have been removed.", 404);
  return tenant;
};

/** Every series with the format in use and its next number. */
export async function listNumbering(tenantId: string, now: Date = new Date()): Promise<{ code: string; series: SeriesState[] }> {
  const tenant = await requireTenant(tenantId);
  const series = await Promise.all(SERIES.map((def) => stateOf(toFormat(def, tenantId, tenant, ownFormatOf(tenant, def)), now)));
  return { code: codeForNumber(tenant.code), series };
}

export interface FormatInput {
  pattern: unknown;
  reset: unknown;
  /** The running number to continue from. Omitted: continue where the series is. */
  next?: unknown;
}

export interface FormatCheck {
  problem: string | null;
  /** The running number the next allocation would use (the requested one when valid). */
  next: number;
  /** The lowest next number allowed (every number below it is already used in this format). */
  minNext: number;
  nextFormatted: string;
}

const parseNext = (value: unknown): number | null | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SEQ ? n : null;
};

interface CheckedFormat {
  problem: string | null;
  /** Null when the pattern itself is unusable. */
  fmt: NumberFormat | null;
  minNext: number;
  next: number;
  /** The next number the admin asked for, when valid. */
  requested?: number;
}

/** Check a format before saving it and say which number it would continue from. Reads only. */
async function checkFormat(def: SeriesDef, tenantId: string, tenant: NonNullable<NumberingTenant>, input: FormatInput, now: Date): Promise<CheckedFormat> {
  const problem = patternProblem(input.pattern, input.reset, def.rules);
  if (problem) return { problem, fmt: null, minNext: 0, next: 0 };
  const own = { pattern: input.pattern as string, reset: input.reset as NumberReset };
  // The default format is checked as the default (its counter, its starting floor), not as a custom one.
  const isDefault = own.pattern === def.defaultPattern && own.reset === def.defaultReset;
  const fmt = toFormat(def, tenantId, tenant, isDefault ? null : own);
  const minNext = (await highestUsed(fmt, now)) + 1;
  const continuing = Math.max(await nextRunningNumber(fmt, now), minNext);
  const requested = parseNext(input.next);
  if (requested === null) {
    return { problem: `Please enter a whole number from 1 to ${MAX_SEQ} as the next number.`, fmt, minNext, next: continuing };
  }
  if (requested !== undefined && requested < minNext) {
    const lastUsed = formatNumber(fmt.pattern, minNext - 1, { date: now, code: fmt.code });
    return { problem: `${lastUsed} is already used. Please start from ${minNext} or higher.`, fmt, minNext, next: continuing };
  }
  return { problem: null, fmt, minNext, next: requested ?? continuing, requested };
}

export async function previewFormat(seriesId: NumberingSeriesId, tenantId: string, input: FormatInput, now: Date = new Date()): Promise<FormatCheck> {
  const def = seriesDef(seriesId);
  const tenant = await requireTenant(tenantId);
  const check = await checkFormat(def, tenantId, tenant, input, now);
  return {
    problem: check.problem,
    next: check.next,
    minNext: check.minNext,
    nextFormatted: check.fmt ? formatNumber(check.fmt.pattern, check.next, { date: now, code: check.fmt.code }) : '',
  };
}

/**
 * Save a Mahallu's format for a series. With `next` the series continues from that running number
 * (it must be above every number already used in the format); without it the series continues where
 * it is. Saving the default format again simply returns the series to its default.
 */
export async function saveFormat(
  seriesId: NumberingSeriesId,
  tenantId: string,
  input: FormatInput,
  actor?: unknown,
  now: Date = new Date()
): Promise<SeriesState> {
  const def = seriesDef(seriesId);
  const tenant = await requireTenant(tenantId);
  const check = await checkFormat(def, tenantId, tenant, input, now);
  if (check.problem || !check.fmt) throw new UserFacingError(check.problem || 'Please check the pattern.', 400);

  const fmt = check.fmt;
  const isDefault = !fmt.custom;
  const path = `settings.numbering.${def.id}`;
  await Tenant.updateOne(
    { _id: tenantId },
    isDefault
      ? { $unset: { [path]: 1 } }
      : { $set: { [path]: { pattern: fmt.pattern, reset: fmt.reset, updatedAt: now, ...(actor ? { updatedBy: actor } : {}) } } }
  );

  const key = counterKey(fmt, now);
  if (check.requested !== undefined) {
    await Counter.findOneAndUpdate({ _id: key }, { $set: { seq: check.requested - 1 } }, { upsert: true });
  } else {
    await catchUp(key, seedOf(fmt, now));
  }
  return stateOf(fmt, now);
}

/** Return a series to its default format. Its numbering continues after the highest number already used. */
export async function resetFormat(seriesId: NumberingSeriesId, tenantId: string, now: Date = new Date()): Promise<SeriesState> {
  const def = seriesDef(seriesId);
  const tenant = await requireTenant(tenantId);
  await Tenant.updateOne({ _id: tenantId }, { $unset: { [`settings.numbering.${def.id}`]: 1 } });
  const fmt = toFormat(def, tenantId, tenant, null);
  await catchUp(counterKey(fmt, now), seedOf(fmt, now));
  return stateOf(fmt, now);
}
