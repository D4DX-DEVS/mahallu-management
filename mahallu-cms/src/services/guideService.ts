import api, { asList } from './api';

/* ------------------------------------------------------------ guide content */

/** One section of an edited chapter, as the API stores it (`sectionId` is the CMS's section `id`). */
export interface GuideSectionOverride {
  sectionId: string;
  title: string;
  intro?: string;
  menu?: string[];
  to?: string;
  figure?: string;
  figureUrl?: string;
  caption?: string;
  steps?: string[];
  points?: string[];
  tip?: string;
  note?: string;
  warn?: string;
}

/** A Super Admin's edit of one built-in chapter. It replaces that chapter's text. */
export interface GuideChapterOverride {
  chapterId: string;
  title: string;
  titleEn: string;
  summary: string;
  hidden: boolean;
  sections: GuideSectionOverride[];
  updatedAt?: string;
}

export type GuideChapterPayload = Omit<GuideChapterOverride, 'chapterId' | 'updatedAt'>;

/* -------------------------------------------------------------- video guide */

export type GuideVideoStatus = 'processing' | 'ready' | 'failed';

export interface GuideVideo {
  id: string;
  number: number;
  title: string;
  description?: string;
  url?: string;
  posterUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  /** Super Admin only. */
  status?: GuideVideoStatus;
  error?: string;
  originalBytes?: number;
  bytes?: number;
}

export interface GuideVideoGroup {
  id: string;
  number: number;
  title: string;
  description?: string;
  videos: GuideVideo[];
}

export interface GuideGroupInput {
  number: number;
  title: string;
  description?: string;
}

export interface GuideVideoInput {
  number: number;
  title: string;
  description?: string;
}

export const guideService = {
  getChapterOverrides: async () => {
    const response = await api.get<{ success: boolean; data: GuideChapterOverride[] }>('/guide/chapters');
    return asList(response.data.data);
  },

  saveChapter: async (chapterId: string, payload: GuideChapterPayload) => {
    const response = await api.put<{ success: boolean; data: GuideChapterOverride }>(`/guide/chapters/${chapterId}`, payload);
    return response.data.data;
  },

  resetChapter: async (chapterId: string) => {
    await api.delete(`/guide/chapters/${chapterId}`);
  },

  uploadImage: async (file: File) => {
    const form = new FormData();
    form.append('image', file);
    const response = await api.post<{ success: boolean; url: string }>('/guide/images', form);
    return response.data.url;
  },

  getVideoGuide: async () => {
    const response = await api.get<{ success: boolean; data: GuideVideoGroup[] }>('/guide/videos');
    return asList(response.data.data).map((group) => ({ ...group, videos: asList(group.videos) }));
  },

  createGroup: async (payload: GuideGroupInput) => {
    await api.post('/guide/video-groups', payload);
  },

  updateGroup: async (id: string, payload: GuideGroupInput) => {
    await api.put(`/guide/video-groups/${id}`, payload);
  },

  deleteGroup: async (id: string) => {
    await api.delete(`/guide/video-groups/${id}`);
  },

  /** Sends the file; the API answers as soon as it has it and compresses in the background. */
  uploadVideo: async (groupId: string, file: File, fields: GuideVideoInput, onProgress?: (percent: number) => void) => {
    const form = new FormData();
    // Text fields first: the server reads the form in order, and validates them once the file is in.
    form.append('title', fields.title);
    form.append('number', String(fields.number));
    if (fields.description) form.append('description', fields.description);
    form.append('video', file);
    await api.post(`/guide/video-groups/${groupId}/videos`, form, {
      // A video is far larger than anything else this app sends; the default timeout must not cut it off.
      timeout: 0,
      onUploadProgress: (event) => {
        if (event.total) onProgress?.(Math.round((event.loaded / event.total) * 100));
      },
    });
  },

  updateVideo: async (videoId: string, payload: GuideVideoInput & { groupId?: string }) => {
    await api.put(`/guide/videos/${videoId}`, payload);
  },

  deleteVideo: async (videoId: string) => {
    await api.delete(`/guide/videos/${videoId}`);
  },
};
