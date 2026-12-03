import mongoose, { Schema, Document } from 'mongoose';

/**
 * A Super Admin's edit of one user-guide chapter.
 *
 * The guide itself ships inside the CMS (text, screenshots, indicator
 * positions). A document here REPLACES the text of the built-in chapter with
 * the same `chapterId`; deleting the document puts the built-in chapter back.
 * The guide is the same for every Mahallu, so nothing here is tenant-scoped.
 */

export interface IGuideSection {
  /** Anchor of the section inside the chapter (the CMS calls it `id`). */
  sectionId: string;
  title: string;
  intro?: string;
  /** Sidebar trail to the page, as the menu prints it. */
  menu?: string[];
  /** Route of the page the section describes. */
  to?: string;
  /** Id of a built-in screenshot (keeps its numbered indicators). */
  figure?: string;
  /** An uploaded replacement screenshot. Wins over `figure`; has no indicators. */
  figureUrl?: string;
  caption?: string;
  steps?: string[];
  points?: string[];
  tip?: string;
  note?: string;
  warn?: string;
}

export interface IGuideChapter extends Document {
  chapterId: string;
  title: string;
  titleEn: string;
  summary: string;
  /** Hidden chapters stay editable but are not shown to Mahallu admins. */
  hidden: boolean;
  sections: IGuideSection[];
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const GuideSectionSchema = new Schema<IGuideSection>(
  {
    sectionId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    intro: { type: String, trim: true },
    menu: [{ type: String, trim: true }],
    to: { type: String, trim: true },
    figure: { type: String, trim: true },
    figureUrl: { type: String, trim: true },
    caption: { type: String, trim: true },
    steps: [{ type: String, trim: true }],
    points: [{ type: String, trim: true }],
    tip: { type: String, trim: true },
    note: { type: String, trim: true },
    warn: { type: String, trim: true },
  },
  { _id: false }
);

const GuideChapterSchema = new Schema<IGuideChapter>(
  {
    chapterId: { type: String, required: true, unique: true, trim: true },
    title: { type: String, required: [true, 'Chapter title is required'], trim: true },
    titleEn: { type: String, trim: true, default: '' },
    summary: { type: String, trim: true, default: '' },
    hidden: { type: Boolean, default: false },
    sections: { type: [GuideSectionSchema], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export default mongoose.model<IGuideChapter>('GuideChapter', GuideChapterSchema);
