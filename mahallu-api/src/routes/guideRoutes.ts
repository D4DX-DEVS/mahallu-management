import express from 'express';
import {
  getGuideChapters,
  saveGuideChapter,
  resetGuideChapter,
  guideImageUpload,
  uploadGuideImage,
  getVideoGuide,
  createVideoGroup,
  updateVideoGroup,
  deleteVideoGroup,
  videoUploadMiddleware,
  discardUploadWhenInvalid,
  uploadGuideVideo,
  updateGuideVideo,
  deleteGuideVideo,
} from '../controllers/guideController';
import { authMiddleware, requireAdmin, superAdminOnly } from '../middleware/authMiddleware';
import { validationHandler } from '../middleware/validationHandler';
import { idParam } from '../validations/common';
import {
  chapterIdParam,
  saveChapterValidation,
  groupValidation,
  updateGroupValidation,
  uploadVideoValidation,
  updateVideoValidation,
} from '../validations/guideValidation';

const router = express.Router();

// The user guide and the video guide are written for the Mahallu admin and are the same for every
// Mahallu. Reading is for the Mahallu admin (and the Super Admin); every change is Super Admin only.
router.use(authMiddleware);
router.use(requireAdmin);

// Written guide: the Super Admin's edits of the built-in chapters.
router.get('/chapters', getGuideChapters);
router.put('/chapters/:chapterId', superAdminOnly, saveChapterValidation, validationHandler, saveGuideChapter);
router.delete('/chapters/:chapterId', superAdminOnly, chapterIdParam, validationHandler, resetGuideChapter);
router.post('/images', superAdminOnly, guideImageUpload, uploadGuideImage);

// Video guide: parts, and the videos inside them.
router.get('/videos', getVideoGuide);
router.post('/video-groups', superAdminOnly, groupValidation, validationHandler, createVideoGroup);
router.put('/video-groups/:id', superAdminOnly, updateGroupValidation, validationHandler, updateVideoGroup);
router.delete('/video-groups/:id', superAdminOnly, idParam('id', 'part'), validationHandler, deleteVideoGroup);
router.post(
  '/video-groups/:id/videos',
  superAdminOnly,
  videoUploadMiddleware,
  uploadVideoValidation,
  discardUploadWhenInvalid,
  validationHandler,
  uploadGuideVideo
);
router.put('/videos/:videoId', superAdminOnly, updateVideoValidation, validationHandler, updateGuideVideo);
router.delete('/videos/:videoId', superAdminOnly, idParam('videoId', 'video'), validationHandler, deleteGuideVideo);

export default router;
