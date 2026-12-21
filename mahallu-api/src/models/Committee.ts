import mongoose, { Schema, Document } from 'mongoose';

export interface ICommittee extends Document {
  tenantId: mongoose.Types.ObjectId;
  name: string;
  nameMl?: string;
  description?: string;
  descriptionMl?: string;
  members: mongoose.Types.ObjectId[];
  termStartDate?: Date;
  termEndDate?: Date;
  maxTermYears: number;
  status: 'active' | 'inactive';
  /**
   * 'mahallu' is the Mahallu's current governing committee: at most one per tenant.
   * 'mahallu_past' is an earlier term of it, kept for reference.
   */
  kind: 'general' | 'mahallu' | 'mahallu_past';
  /**
   * Office bearers (President, Secretary, ...) of the committee. memberName is the name at the time
   * of saving, so a past term still reads right after a member is renamed or removed; a past term may
   * also name someone who was never in the member list (member left empty).
   */
  officeBearers: Array<{ member?: mongoose.Types.ObjectId; memberName?: string; role: string }>;
  createdAt: Date;
  updatedAt: Date;
}

const CommitteeSchema = new Schema<ICommittee>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: [true, 'Please select a Mahallu before continuing.'],
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Committee name is required'],
      trim: true,
    },
    nameMl: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    descriptionMl: {
      type: String,
      trim: true,
    },
    members: [{
      type: Schema.Types.ObjectId,
      ref: 'Member',
    }],
    termStartDate: {
      type: Date,
    },
    termEndDate: {
      type: Date,
      index: true,
    },
    maxTermYears: {
      type: Number,
      default: 3,
      min: 1,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
    kind: {
      type: String,
      enum: ['general', 'mahallu', 'mahallu_past'],
      default: 'general',
    },
    officeBearers: [
      {
        _id: false,
        member: { type: Schema.Types.ObjectId, ref: 'Member' },
        memberName: { type: String, trim: true, maxlength: 200 },
        role: { type: String, required: true, trim: true, maxlength: 60 },
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Hot list queries: status board and the "term expiring" sweep
CommitteeSchema.index({ tenantId: 1, status: 1 });
CommitteeSchema.index({ tenantId: 1, termEndDate: 1 });
// One current governing (Mahallu) committee per tenant; past terms ('mahallu_past') are not limited
CommitteeSchema.index({ tenantId: 1, kind: 1 }, { unique: true, partialFilterExpression: { kind: 'mahallu' } });

export default mongoose.model<ICommittee>('Committee', CommitteeSchema);

