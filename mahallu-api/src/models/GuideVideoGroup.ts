import mongoose, { Schema, Document, Types } from 'mongoose';

/**
 * The video guide: parts ("groups"), each holding its numbered videos.
 *
 * Videos are embedded in their part on purpose. A part has a handful of videos
 * and they are always read together, and the production cluster is close to
 * its collection limit, so this feature takes one collection instead of two.
 * The video guide is the same for every Mahallu: nothing here is tenant-scoped.
 */

export type GuideVideoStatus = 'processing' | 'ready' | 'failed';

export interface IGuideVideo {
  _id: Types.ObjectId;
  /** Position inside the part, as the Super Admin numbered it. */
  number: number;
  title: string;
  description?: string;
  /** `processing` while the upload is being compressed; only `ready` videos are shown to Mahallu admins. */
  status: GuideVideoStatus;
  /** Why compression failed, in words for the Super Admin. */
  error?: string;
  url?: string;
  /** Storage key of the compressed video, kept so the object can be deleted. */
  key?: string;
  posterUrl?: string;
  posterKey?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  /** Size of the file as uploaded, and of the compressed file that is served. */
  originalBytes?: number;
  bytes?: number;
  createdAt: Date;
}

export interface IGuideVideoGroup extends Document {
  /** Part number: parts are shown in this order. */
  number: number;
  title: string;
  description?: string;
  videos: Types.DocumentArray<IGuideVideo & Types.Subdocument>;
  createdAt: Date;
  updatedAt: Date;
}

const GuideVideoSchema = new Schema<IGuideVideo>({
  number: { type: Number, required: true, min: 1 },
  title: { type: String, required: [true, 'Video title is required'], trim: true },
  description: { type: String, trim: true },
  status: { type: String, enum: ['processing', 'ready', 'failed'], default: 'processing' },
  error: { type: String, trim: true },
  url: { type: String, trim: true },
  key: { type: String, trim: true },
  posterUrl: { type: String, trim: true },
  posterKey: { type: String, trim: true },
  durationSec: { type: Number },
  width: { type: Number },
  height: { type: Number },
  originalBytes: { type: Number },
  bytes: { type: Number },
  createdAt: { type: Date, default: Date.now },
});

const GuideVideoGroupSchema = new Schema<IGuideVideoGroup>(
  {
    number: { type: Number, required: true, min: 1 },
    title: { type: String, required: [true, 'Part title is required'], trim: true },
    description: { type: String, trim: true },
    videos: { type: [GuideVideoSchema], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model<IGuideVideoGroup>('GuideVideoGroup', GuideVideoGroupSchema);
