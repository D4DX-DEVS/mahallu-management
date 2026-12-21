import mongoose, { Schema, Document } from 'mongoose';
import { registerIndexMonitor } from '../utils/indexMonitor';

/*
 * Mahallu committee elections.
 *
 * There are no nominations: every member who meets the candidate rules is a candidate, and every member who
 * meets the voter rules may vote once, for up to `slots` candidates (themselves included). Family heads vote
 * in the member app; other members vote on the public link after proving who they are (Family ID, a mobile
 * number registered for the family, and their date of birth).
 *
 * Who may stand and who may vote is fixed when the election is PUBLISHED (candidateIds / voterIds), so the
 * counts (voted / pending) and the ballot stay the same for the whole election even if members are added,
 * edited or have a birthday meanwhile.
 *
 * Votes are NOT secret: the Mahallu admin sees each voter's choices (that is what was asked for).
 */

export type ElectionStatus = 'draft' | 'published' | 'closed' | 'cancelled';
export type GenderRule = 'any' | 'male' | 'female';

export interface EligibilityRules {
  minAge?: number;
  maxAge?: number;
  gender?: GenderRule;
}

export interface IElection extends Document {
  tenantId: mongoose.Types.ObjectId;
  title: string;
  titleMl?: string;
  description?: string;
  /** How many members are elected; a voter ticks at least 1 and at most this many. */
  slots: number;
  candidateRules: EligibilityRules;
  voterRules: EligibilityRules;
  /** Voting closes at this moment (the due date). */
  endsAt: Date;
  status: ElectionStatus;
  /** Random code in the public voting link (/vote/<code>), set when published. */
  publicCode?: string;
  /** Snapshot taken when published. Not selected by default (they can be large). */
  candidateIds?: mongoose.Types.ObjectId[];
  voterIds?: mongoose.Types.ObjectId[];
  candidateCount?: number;
  voterCount?: number;
  publishedAt?: Date;
  publishedBy?: mongoose.Types.ObjectId;
  closedAt?: Date;
  closedBy?: mongoose.Types.ObjectId;
  cancelledAt?: Date;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IElectionVote extends Document {
  tenantId: mongoose.Types.ObjectId;
  electionId: mongoose.Types.ObjectId;
  /** The member who voted (one vote per member per election). */
  voterId: mongoose.Types.ObjectId;
  voterFamilyId?: mongoose.Types.ObjectId;
  candidateIds: mongoose.Types.ObjectId[];
  /** app = a family head in the member app; link = the public voting link. */
  channel: 'app' | 'link';
  /** The signed-in account (app votes). */
  userId?: mongoose.Types.ObjectId;
  /** Last ten digits of the mobile number used on the link. */
  verifiedPhone?: string;
  createdAt: Date;
  updatedAt: Date;
}

const rulesSchema = new Schema<EligibilityRules>(
  {
    minAge: { type: Number, min: 0, max: 150 },
    maxAge: { type: Number, min: 0, max: 150 },
    gender: { type: String, enum: ['any', 'male', 'female'], default: 'any' },
  },
  { _id: false }
);

const ElectionSchema = new Schema<IElection>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    titleMl: { type: String, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 2000 },
    slots: { type: Number, required: true, min: 1, max: 100 },
    candidateRules: { type: rulesSchema, default: () => ({}) },
    voterRules: { type: rulesSchema, default: () => ({}) },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'published', 'closed', 'cancelled'], default: 'draft' },
    publicCode: { type: String, trim: true },
    candidateIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Member' }], default: undefined, select: false },
    voterIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Member' }], default: undefined, select: false },
    candidateCount: Number,
    voterCount: Number,
    publishedAt: Date,
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelledAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// The link code finds the election from an unauthenticated request: unique across every Mahallu.
ElectionSchema.index({ publicCode: 1 }, { unique: true, partialFilterExpression: { publicCode: { $type: 'string' } } });
ElectionSchema.index({ tenantId: 1, status: 1, endsAt: -1 });

const ElectionVoteSchema = new Schema<IElectionVote>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    electionId: { type: Schema.Types.ObjectId, ref: 'Election', required: true },
    voterId: { type: Schema.Types.ObjectId, ref: 'Member', required: true },
    voterFamilyId: { type: Schema.Types.ObjectId, ref: 'Family' },
    candidateIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Member' }], required: true },
    channel: { type: String, enum: ['app', 'link'], required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedPhone: { type: String, trim: true, maxlength: 15 },
  },
  { timestamps: true }
);

// One vote per member per election, enforced by the database (a double tap or two devices race here).
ElectionVoteSchema.index({ electionId: 1, voterId: 1 }, { unique: true });
ElectionVoteSchema.index({ tenantId: 1, electionId: 1, createdAt: -1 });

export const Election = mongoose.model<IElection>('Election', ElectionSchema);
export const ElectionVote = mongoose.model<IElectionVote>('ElectionVote', ElectionVoteSchema);

for (const model of [Election, ElectionVote]) registerIndexMonitor(model);
