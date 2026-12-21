import mongoose, { Schema } from 'mongoose';
import { Varisangya, IVarisangya, IZakat, RECEIVED_PAYMENT_STATUS } from '../models/Collectible';
import Family from '../models/Family';
import Member from '../models/Member';
import Tenant from '../models/Tenant';
import { MasterCategoryValue as CategoryValue } from '../models/MasterCategory';
import { sendWhatsAppMessage } from './dxingService';
import { amountAfterYear, amountForYear, currentMonthKey, istYearRange, monthIndex, yearStanding } from '../utils/varisangyaPeriod';

// Durable "reminder already sent this month" flag, survives restarts
const ReminderLog = mongoose.model(
  'ReminderLog',
  new Schema(
    {
      tenantId: { type: Schema.Types.ObjectId, required: true },
      month: { type: String, required: true }, // 'YYYY-MM'
    },
    { timestamps: true }
  ).index({ tenantId: 1, month: 1 }, { unique: true })
);

export interface DueStanding {
  year: number;
  varisangyaGrade?: string;
  monthlyAmount: number;
  /** Months billed so far this year. */
  monthsDue: number;
  expectedAmount: number;
  paidAmount: number;
  dueAmount: number;
  /** Paid beyond what is billed so far (months paid in advance). */
  advanceAmount: number;
  paidMonths: number;
  /** Last month the payments settle, 'YYYY-MM', or null. */
  paidThrough: string | null;
}

export interface FamilyDue extends DueStanding {
  familyId: string;
  houseName: string;
  familyHead?: string;
  contactNo?: string;
}

export interface MemberDue extends DueStanding {
  memberId: string;
  name: string;
  mahallId?: string;
  familyId?: string;
  familyName?: string;
  phone?: string;
  /** First month the person's own varisangya is due. */
  from?: string;
}

type GradeLookup = (grade: string | undefined) => number | undefined;

/**
 * Grade -> monthly amount. Families and persons store the grade NAME the Mahallu set up in its own settings
 * (Mahall settings > varisangya grades), so that list is read first. The global 'varisangya_grade' category
 * (master data, matched by code) is the fallback for older data, then the Mahallu's default amount.
 */
const gradeLookupFor = async (tenant: {
  settings?: { varisangyaAmount?: number; varisangyaGrades?: Array<{ name?: string; amount?: number }> };
}): Promise<GradeLookup> => {
  const own = new Map<string, number>();
  for (const g of tenant.settings?.varisangyaGrades || []) {
    if (g?.name && typeof g.amount === 'number') own.set(g.name.trim().toLowerCase(), g.amount);
  }
  const values = await CategoryValue.find({ categoryKey: 'varisangya_grade', status: 'active' }, 'code amount').lean();
  const global = new Map<string, number>(values.map((v: any) => [String(v.code), v.amount ?? 0]));
  return (grade) => {
    if (!grade) return undefined;
    return own.get(grade.trim().toLowerCase()) ?? global.get(grade);
  };
};

const monthlyAmountFor = (
  grade: string | undefined,
  lookup: GradeLookup,
  tenant: { settings?: { varisangyaAmount?: number } }
): number => lookup(grade) ?? tenant.settings?.varisangyaAmount ?? 0;

/** Received payments (verified, or older rows with no status) that can count toward `year`. */
/** `withLater`: also payments for months after `year` (paid ahead), for a year that is still running. */
const paymentsTouchingYear = (match: Record<string, any>, year: number, withLater = false) =>
  Varisangya.find({
    ...match,
    // Only RECEIVED money reduces dues. A pending member submission is unconfirmed (no wallet, ledger or
    // receipt yet), so it must neither hide a due nor suppress the reminder.
    status: RECEIVED_PAYMENT_STATUS,
    $or: [
      // a payment that says which months it pays for, and some of them are in this year (or later)
      withLater
        ? { periodTo: { $gte: `${year}-01` } }
        : { periodFrom: { $lte: `${year}-12` }, periodTo: { $gte: `${year}-01` } },
      // an older payment (no months): it belongs to the year it was paid in
      { periodFrom: null, paymentDate: istYearRange(year) },
    ],
  })
    .select('familyId memberId amount paymentDate periodFrom periodTo')
    .lean();

/** Per owner: paid toward `year`, and paid for months after it. */
const sumByOwner = (rows: any[], field: 'familyId' | 'memberId', year: number) => {
  const paid = new Map<string, { inYear: number; after: number }>();
  for (const row of rows) {
    const owner = row[field] ? String(row[field]) : '';
    if (!owner) continue;
    const sum = paid.get(owner) || { inYear: 0, after: 0 };
    sum.inYear += amountForYear(row, year);
    sum.after += amountAfterYear(row, year);
    paid.set(owner, sum);
  }
  return paid;
};

const isRunningOrLater = (year: number) => year >= Number(currentMonthKey().slice(0, 4));

const resolveYear = (year?: number): number => {
  const current = Number(currentMonthKey().slice(0, 4));
  return Number.isInteger(year) && (year as number) >= 2000 && (year as number) <= 2100 ? (year as number) : current;
};

/**
 * Dues per family for a calendar year (the current one by default):
 * due = monthlyAmount * months billed so far - paid toward that year.
 * Payments count toward the months they cover (advance / arrears), see utils/varisangyaPeriod.ts.
 */
export const computeFamilyDues = async (
  tenantId: string | mongoose.Types.ObjectId,
  opts: { year?: number; familyId?: string | mongoose.Types.ObjectId } = {}
): Promise<FamilyDue[]> => {
  const tenant = await Tenant.findById(tenantId).select('settings').lean();
  if (!tenant) return [];
  const year = resolveYear(opts.year);
  const tenantOid = new mongoose.Types.ObjectId(String(tenantId));
  const one = opts.familyId ? new mongoose.Types.ObjectId(String(opts.familyId)) : undefined;

  const [lookup, families, rows] = await Promise.all([
    gradeLookupFor(tenant as any),
    Family.find({ tenantId, status: 'approved', ...(one ? { _id: one } : {}) })
      .select('houseName familyHead contactNo varisangyaGrade')
      .lean(),
    // A member's own submission carries the family id too: it is family money, as it has always been.
    paymentsTouchingYear({ tenantId: tenantOid, familyId: one ?? { $ne: null } }, year, isRunningOrLater(year)),
  ]);
  const paidMap = sumByOwner(rows, 'familyId', year);

  return families.map((f: any) => {
    const monthlyAmount = monthlyAmountFor(f.varisangyaGrade, lookup, tenant as any);
    return {
      familyId: String(f._id),
      houseName: f.houseName,
      familyHead: f.familyHead,
      contactNo: f.contactNo,
      varisangyaGrade: f.varisangyaGrade,
      year,
      monthlyAmount,
      ...yearStanding(monthlyAmount, year, paidMap.get(String(f._id))?.inYear || 0, {
        paidAfter: paidMap.get(String(f._id))?.after,
      }),
    };
  });
};

/** A person's own monthly varisangya: their custom amount, else their grade's amount, else 0. */
export const personalMonthlyAmount = (
  plan: { amount?: number; grade?: string } | undefined,
  lookup: GradeLookup
): number => {
  if (!plan) return 0;
  if (typeof plan.amount === 'number' && plan.amount > 0) return plan.amount;
  return lookup(plan.grade) ?? 0;
};

/**
 * Dues per person with their OWN varisangya (Member.personalVarisangya), for a calendar year.
 * Only payments recorded for the person alone (member id, no family id) count: a payment with a family id
 * is family money (see computeFamilyDues). Months before the plan's first month are never due.
 */
export const computeMemberDues = async (
  tenantId: string | mongoose.Types.ObjectId,
  opts: { year?: number; memberId?: string | mongoose.Types.ObjectId } = {}
): Promise<MemberDue[]> => {
  const tenant = await Tenant.findById(tenantId).select('settings').lean();
  if (!tenant) return [];
  const year = resolveYear(opts.year);
  const tenantOid = new mongoose.Types.ObjectId(String(tenantId));
  const one = opts.memberId ? new mongoose.Types.ObjectId(String(opts.memberId)) : undefined;

  const [lookup, members, rows] = await Promise.all([
    gradeLookupFor(tenant as any),
    Member.find({
      tenantId,
      'personalVarisangya.enabled': true,
      status: 'active',
      isDead: { $ne: true },
      ...(one ? { _id: one } : {}),
    })
      .select('name mahallId familyId familyName phone personalVarisangya')
      .lean(),
    paymentsTouchingYear({ tenantId: tenantOid, memberId: one ?? { $ne: null }, familyId: null }, year, isRunningOrLater(year)),
  ]);
  const paidMap = sumByOwner(rows, 'memberId', year);

  return members.map((m: any) => {
    const plan = m.personalVarisangya || {};
    const monthlyAmount = personalMonthlyAmount(plan, lookup);
    return {
      memberId: String(m._id),
      name: m.name,
      mahallId: m.mahallId,
      familyId: m.familyId ? String(m.familyId) : undefined,
      familyName: m.familyName,
      phone: m.phone,
      from: plan.from,
      varisangyaGrade: plan.amount ? undefined : plan.grade,
      year,
      monthlyAmount,
      ...yearStanding(monthlyAmount, year, paidMap.get(String(m._id))?.inYear || 0, {
        startKey: plan.from,
        paidAfter: paidMap.get(String(m._id))?.after,
      }),
    };
  });
};

/** Grade lookup for one Mahallu, for callers that show a monthly amount (personal plan list). */
export const gradeLookupForTenant = async (tenantId: string | mongoose.Types.ObjectId): Promise<GradeLookup> => {
  const tenant = await Tenant.findById(tenantId).select('settings').lean();
  return gradeLookupFor((tenant as any) || {});
};

const tenantName = async (tenantId: mongoose.Types.ObjectId): Promise<string> => {
  const t = await Tenant.findById(tenantId).select('name').lean();
  return t?.name || 'Mahallu';
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (key: string) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
/** 'Jan 2026' or 'Jan 2026 - Mar 2026 (3 months)'. */
export const periodLabel = (from: string, to: string): string => {
  const months = monthIndex(to) - monthIndex(from) + 1;
  return from === to ? monthLabel(from) : `${monthLabel(from)} - ${monthLabel(to)} (${months} months)`;
};

/** WhatsApp receipt after an admin records a varisangya payment. Fire-and-forget. */
export const sendVarisangyaReceipt = async (varisangya: IVarisangya): Promise<void> => {
  try {
    let phone: string | undefined;
    let payer = '';

    if (varisangya.familyId) {
      const family = await Family.findById(varisangya.familyId).select('houseName contactNo').lean();
      phone = family?.contactNo;
      payer = family?.houseName || '';
    } else if (varisangya.memberId) {
      const member = await Member.findById(varisangya.memberId).select('name phone').lean();
      phone = member?.phone;
      payer = member?.name || '';
    }
    if (!phone) return;

    const name = await tenantName(varisangya.tenantId);
    const message =
      `*${name}*\n` +
      `Varisangya payment received.\n\n` +
      `Payer: ${payer}\n` +
      `Amount: ₹${varisangya.amount}\n` +
      `Receipt No: ${varisangya.receiptNo || 'N/A'}\n` +
      `Date: ${new Date(varisangya.paymentDate).toLocaleDateString('en-IN')}\n` +
      (varisangya.periodFrom && varisangya.periodTo ? `For: ${periodLabel(varisangya.periodFrom, varisangya.periodTo)}\n` : '') +
      `\n` +
      `Thank you. / നന്ദി.`;

    await sendWhatsAppMessage(phone, message);
  } catch (err: any) {
    console.error('[WhatsApp receipt] varisangya send failed:', err?.message || err);
  }
};

/** WhatsApp receipt after an admin records a zakat payment. Fire-and-forget. */
export const sendZakatReceipt = async (zakat: IZakat): Promise<void> => {
  try {
    let phone: string | undefined;
    if (zakat.payerId) {
      const member = await Member.findById(zakat.payerId).select('phone').lean();
      phone = member?.phone;
    }
    if (!phone) return;

    const name = await tenantName(zakat.tenantId);
    const message =
      `*${name}*\n` +
      `Zakat payment received.\n\n` +
      `Payer: ${zakat.payerName}\n` +
      `Amount: ₹${zakat.amount}\n` +
      `Receipt No: ${zakat.receiptNo || 'N/A'}\n` +
      `Date: ${new Date(zakat.paymentDate).toLocaleDateString('en-IN')}\n\n` +
      `Thank you. / നന്ദി.`;

    await sendWhatsAppMessage(phone, message);
  } catch (err: any) {
    console.error('[WhatsApp receipt] zakat send failed:', err?.message || err);
  }
};

const REMINDER_DAY = Number(process.env.VARISANGYA_REMINDER_DAY || 5); // day of month
const REMINDER_HOUR = Number(process.env.VARISANGYA_REMINDER_HOUR || 10); // local hour

const runMonthlyReminders = async (): Promise<void> => {
  const now = new Date();
  if (now.getDate() !== REMINDER_DAY || now.getHours() < REMINDER_HOUR) return;

  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const tenants = await Tenant.find({ status: 'active' }).select('name').lean();

  for (const tenant of tenants) {
    // Unique index makes this the send-once guard per tenant per month
    try {
      await ReminderLog.create({ tenantId: tenant._id, month });
    } catch {
      continue; // already sent this month
    }

    const dues = (await computeFamilyDues(tenant._id as any)).filter((d) => d.dueAmount > 0 && d.contactNo);
    console.info(`[Reminder] ${tenant.name}: sending ${dues.length} varisangya reminders for ${month}`);

    for (const due of dues) {
      const message =
        `*${tenant.name}*\n` +
        `Varisangya reminder / മാസവരി ഓർമ്മപ്പെടുത്തൽ\n\n` +
        `House: ${due.houseName}\n` +
        `Pending amount: ₹${due.dueAmount}\n\n` +
        `Please pay at the Mahallu office or through the member portal.`;
      try {
        await sendWhatsAppMessage(due.contactNo as string, message);
      } catch (err: any) {
        console.error(`[Reminder] failed for ${due.houseName}:`, err?.message || err);
      }
      // ponytail: 1s gap to stay under gateway rate limits; queue it if volumes grow
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
};

/** Hourly tick; sends monthly varisangya reminders on the configured day. */
export const startVarisangyaReminderScheduler = (): (() => void) => {
  // ponytail: setInterval instead of a cron dep; durable ReminderLog flag prevents double sends across restarts
  const timer = setInterval(() => {
    runMonthlyReminders().catch((err) => console.error('[Reminder] scheduler error:', err?.message || err));
  }, 60 * 60 * 1000);
  // Never keep the process alive on its own, and hand back a stop function for graceful shutdown.
  timer.unref?.();
  console.info(`[Reminder] Varisangya reminder scheduler started (day ${REMINDER_DAY}, hour ${REMINDER_HOUR})`);
  return () => clearInterval(timer);
};
