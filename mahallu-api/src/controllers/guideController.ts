import { NextFunction, Request, Response } from 'express';
import { validationResult } from 'express-validator';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import GuideChapter from '../models/GuideChapter';
import GuideVideoGroup, { IGuideVideo } from '../models/GuideVideoGroup';
import { AuthRequest } from '../middleware/authMiddleware';
import { uploadFileToSpaces, deleteGuideVideoObject } from '../services/uploadService';
import { enqueueVideoProcessing, VIDEO_TMP_DIR } from '../services/videoGuideService';
import { detectContentType, looksLikeVideo } from '../utils/fileGuard';
import { sendFailure, UserFacingError } from '../utils/userMessages';

/* ------------------------------------------------------------ guide content */

const CHAPTER_FIELDS = ['title', 'titleEn', 'summary', 'hidden'] as const;
const SECTION_FIELDS = [
  'sectionId', 'title', 'intro', 'menu', 'to', 'figure', 'figureUrl', 'caption', 'steps', 'points', 'tip', 'note', 'warn',
] as const;

/** Every edited chapter. The CMS lays these over the built-in guide; a Mahallu admin's page drops the hidden ones. */
export const getGuideChapters = async (_req: AuthRequest, res: Response) => {
  try {
    const chapters = await GuideChapter.find().select('-__v -updatedBy').lean();
    res.json({ success: true, data: chapters });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't load the guide right now. Please try again.");
  }
};

export const saveGuideChapter = async (req: AuthRequest, res: Response) => {
  try {
    // Only the fields a chapter has: the body is never spread into the document.
    const update: Record<string, unknown> = { updatedBy: req.user?._id };
    for (const field of CHAPTER_FIELDS) update[field] = req.body[field] ?? (field === 'hidden' ? false : '');
    update.sections = (req.body.sections as Record<string, unknown>[]).map((section) =>
      Object.fromEntries(SECTION_FIELDS.filter((field) => section[field] !== undefined && section[field] !== '').map((field) => [field, section[field]]))
    );

    const chapter = await GuideChapter.findOneAndUpdate(
      { chapterId: req.params.chapterId },
      { $set: update, $setOnInsert: { chapterId: req.params.chapterId } },
      { new: true, upsert: true, runValidators: true }
    ).select('-__v -updatedBy');
    res.json({ success: true, data: chapter });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the chapter. Please try again.", error?.name === 'ValidationError' ? 400 : 500);
  }
};

/** Removes the edit, which puts the built-in chapter back. */
export const resetGuideChapter = async (req: AuthRequest, res: Response) => {
  try {
    await GuideChapter.deleteOne({ chapterId: req.params.chapterId });
    res.json({ success: true });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't reset the chapter. Please try again.");
  }
};

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const guideImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
}).single('image');

/** A replacement screenshot for a guide section. Stored like banner images: public, on the CDN. */
export const uploadGuideImage = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Please choose an image to upload.' });
    // The bytes decide what the file is, not the Content-Type the client wrote (see utils/fileGuard.ts).
    const detected = detectContentType(req.file.buffer);
    if (!detected || !IMAGE_TYPES.includes(detected)) {
      throw new UserFacingError("That file doesn't look like an image. Please choose a JPEG, PNG or WebP image.", 400);
    }
    req.file.mimetype = detected;
    const url = await uploadFileToSpaces(req.file, 'guide');
    res.json({ success: true, url });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't upload the screenshot. Please try again.");
  }
};

/* -------------------------------------------------------------- video guide */

const MAX_VIDEO_MB = Number(process.env.GUIDE_VIDEO_MAX_MB) || 500;

const videoUpload = multer({
  storage: multer.diskStorage({
    // A function, not a path: multer creates a string destination once, at start-up, and the
    // start-up clean-up removes this folder.
    destination: (_req, _file, cb) => {
      fs.mkdir(VIDEO_TMP_DIR, { recursive: true }, (error) => cb(error, VIDEO_TMP_DIR));
    },
    // Never the client's file name: the upload is only ever addressed by this random one.
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 11)}.upload`),
  }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
}).single('video');

/** multer for the video field, with size and form errors answered in the Super Admin's words. */
export const videoUploadMiddleware = (req: Request, res: Response, next: NextFunction) => {
  videoUpload(req, res, (error: any) => {
    if (!error) return next();
    if (req.file) fs.unlink(req.file.path, () => undefined);
    const tooLarge = error?.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge
        ? `That video is too large. Please choose a video under ${MAX_VIDEO_MB} MB.`
        : "We couldn't read that upload. Please choose the video and try again.",
    });
  });
};

/** Sits between the validators and validationHandler: a rejected form must not leave its file behind. */
export const discardUploadWhenInvalid = (req: Request, _res: Response, next: NextFunction) => {
  if (req.file && !validationResult(req).isEmpty()) fs.unlink(req.file.path, () => undefined);
  next();
};

const readHead = async (file: string): Promise<Buffer> => {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(16), 0, 16, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const GROUP_NOT_FOUND = "We couldn't find that part. It may have been removed.";
const VIDEO_NOT_FOUND = "We couldn't find that video. It may have been removed.";

const byNumber = <T extends { number: number; createdAt?: Date }>(a: T, b: T) =>
  a.number - b.number || new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime();

/**
 * Parts with their videos, in number order. The Super Admin sees everything, including videos that
 * are still being compressed or failed. A Mahallu admin sees only what can be played: `ready` videos,
 * parts that have at least one, and none of the storage or upload detail.
 */
export const getVideoGuide = async (req: AuthRequest, res: Response) => {
  try {
    const groups = await GuideVideoGroup.find()
      .select('-__v')
      .lean<Array<{ _id: unknown; number: number; title: string; description?: string; createdAt: Date; videos: IGuideVideo[] }>>();
    const data = groups
      .sort(byNumber)
      .map((group) => {
        const videos = [...group.videos].sort(byNumber);
        if (req.isSuperAdmin) return { ...group, videos: videos.map(({ key, posterKey, ...video }) => video) };
        return {
          _id: group._id,
          number: group.number,
          title: group.title,
          description: group.description,
          videos: videos
            .filter((video) => video.status === 'ready' && video.url)
            .map(({ _id, number, title, description, url, posterUrl, durationSec, width, height }) => ({
              _id, number, title, description, url, posterUrl, durationSec, width, height,
            })),
        };
      })
      .filter((group) => req.isSuperAdmin || group.videos.length > 0);
    res.json({ success: true, data });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't load the video guide right now. Please try again.");
  }
};

const groupFields = (body: Record<string, unknown>) => ({
  title: body.title,
  number: Number(body.number),
  description: body.description || undefined,
});

export const createVideoGroup = async (req: AuthRequest, res: Response) => {
  try {
    const group = await GuideVideoGroup.create(groupFields(req.body));
    res.status(201).json({ success: true, data: group });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the part. Please try again.", error?.name === 'ValidationError' ? 400 : 500);
  }
};

export const updateVideoGroup = async (req: AuthRequest, res: Response) => {
  try {
    const { title, number, description } = groupFields(req.body);
    const group = await GuideVideoGroup.findByIdAndUpdate(
      req.params.id,
      { $set: { title, number, ...(description ? { description } : {}) }, ...(description ? {} : { $unset: { description: 1 } }) },
      { new: true, runValidators: true }
    );
    if (!group) return res.status(404).json({ success: false, message: GROUP_NOT_FOUND });
    res.json({ success: true, data: group });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the part. Please try again.", error?.name === 'ValidationError' ? 400 : 500);
  }
};

/** Only an empty part can be deleted: a part's videos are moved or deleted first, one deliberate step each. */
export const deleteVideoGroup = async (req: AuthRequest, res: Response) => {
  try {
    const removed = await GuideVideoGroup.findOneAndDelete({ _id: req.params.id, videos: { $size: 0 } });
    if (removed) return res.json({ success: true });
    const exists = await GuideVideoGroup.exists({ _id: req.params.id });
    if (!exists) return res.status(404).json({ success: false, message: GROUP_NOT_FOUND });
    res.status(409).json({ success: false, message: 'This part still has videos. Move or delete them first.' });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't delete the part. Please try again.");
  }
};

/**
 * Takes the upload, answers at once, and compresses in the background (services/videoGuideService.ts).
 * The video is listed as `processing` until that finishes.
 */
export const uploadGuideVideo = async (req: AuthRequest, res: Response) => {
  const file = req.file;
  let queued = false;
  try {
    if (!file) return res.status(400).json({ success: false, message: 'Please choose a video to upload.' });
    if (!looksLikeVideo(await readHead(file.path))) {
      throw new UserFacingError("That file doesn't look like a video. Please choose an MP4, MOV or WebM video.", 400);
    }

    const group = await GuideVideoGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ success: false, message: GROUP_NOT_FOUND });

    group.videos.push({
      number: Number(req.body.number),
      title: req.body.title,
      description: req.body.description || undefined,
      status: 'processing',
      originalBytes: file.size,
    } as any);
    const video = group.videos[group.videos.length - 1];
    await group.save();

    enqueueVideoProcessing(String(video._id), file.path);
    queued = true;
    res.status(201).json({ success: true, data: { _id: video._id, groupId: group._id, status: video.status } });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't upload the video. Please try again.");
  } finally {
    // Once queued the file belongs to the compression job; before that, nothing else will remove it.
    if (file && !queued) fs.unlink(path.resolve(file.path), () => undefined);
  }
};

/** Title, number, description and, when `groupId` names another part, which part the video is in. */
export const updateGuideVideo = async (req: AuthRequest, res: Response) => {
  try {
    const { videoId } = req.params;
    const group = await GuideVideoGroup.findOne({ 'videos._id': videoId });
    const video = group?.videos.id(videoId);
    if (!group || !video) return res.status(404).json({ success: false, message: VIDEO_NOT_FOUND });

    video.title = req.body.title;
    video.number = Number(req.body.number);
    video.description = req.body.description || undefined;

    const targetId = req.body.groupId as string | undefined;
    if (targetId && targetId !== String(group._id)) {
      // Added to the new part before it is taken out of the old one: if the second write fails the
      // video shows twice, which the Super Admin can see and fix, instead of not at all.
      const moved = await GuideVideoGroup.updateOne({ _id: targetId }, { $push: { videos: video.toObject() } });
      if (moved.matchedCount === 0) return res.status(404).json({ success: false, message: GROUP_NOT_FOUND });
      await GuideVideoGroup.updateOne({ _id: group._id }, { $pull: { videos: { _id: video._id } } });
    } else {
      await group.save();
    }
    res.json({ success: true });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the video. Please try again.", error?.name === 'ValidationError' ? 400 : 500);
  }
};

export const deleteGuideVideo = async (req: AuthRequest, res: Response) => {
  try {
    const { videoId } = req.params;
    const group = await GuideVideoGroup.findOneAndUpdate({ 'videos._id': videoId }, { $pull: { videos: { _id: videoId } } });
    const video = group?.videos.id(videoId);
    if (!video) return res.status(404).json({ success: false, message: VIDEO_NOT_FOUND });
    // The record is gone first, so a failed storage delete leaves an unused file, never a broken video.
    // A video still being compressed has no objects yet; the job removes them when it finds no record.
    await Promise.all([video.key, video.posterKey].filter(Boolean).map((key) => deleteGuideVideoObject(key)));
    res.json({ success: true });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't delete the video. Please try again.");
  }
};
