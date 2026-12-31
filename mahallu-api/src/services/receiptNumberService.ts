import mongoose from 'mongoose';
import { NumberingSeriesId, allocateNumber, peekNextNumber } from './numberingService';

/**
 * Receipt numbers for varisangya and zakat payments.
 *
 * Numbers come from the shared numbering engine (services/numberingService.ts): one atomic counter per
 * (kind, Mahallu), `receipt:<kind>:<tenantId>`, written in the Mahallu's own receipt format, or by
 * default as a plain number continuing after the highest plain 1-9 digit receipt number already used
 * (never below 14000, as before). Numbers already in use are skipped; the counter never goes
 * backwards, so a number is never reissued, and a failed save leaves a gap, which is the price of
 * never handing out the same number twice.
 */

export type ReceiptKind = 'varisangya' | 'zakat';

const SERIES: Record<ReceiptKind, NumberingSeriesId> = {
  varisangya: 'varisangya_receipt',
  zakat: 'zakat_receipt',
};

/** What a client may supply as its own receipt number. */
export const CLIENT_RECEIPT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,31}$/;

export const receiptCounterKey = (kind: ReceiptKind, tenantId: string | mongoose.Types.ObjectId) =>
  `receipt:${kind}:${String(tenantId)}`;

/** Reserve the next free receipt number for this tenant and kind. */
export const allocateReceiptNo = (kind: ReceiptKind, tenantId: string | mongoose.Types.ObjectId): Promise<string> =>
  allocateNumber(SERIES[kind], String(tenantId));

/**
 * The number the next payment will most likely get. INFORMATIONAL ONLY: it is not reserved, so a payment
 * saved by someone else in between takes it and the saved payment gets the following one. Read-only.
 */
export const peekNextReceiptNo = (kind: ReceiptKind, tenantId: string | mongoose.Types.ObjectId): Promise<string> =>
  peekNextNumber(SERIES[kind], String(tenantId));
