import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { guideService, type GuideChapterOverride } from '@/services/guideService';
import { guideChapters as builtInChapters } from './index';
import { mergeChapters } from './merge';
import type { GuideChapter } from './types';

interface GuideContentState {
  edits: GuideChapterOverride[];
  /** `ready` also covers "the request failed": the built-in guide is then shown as it is. */
  status: 'idle' | 'loading' | 'ready';
  load: (force?: boolean) => Promise<void>;
}

/** The Super Admin's edits, fetched once per session and again after a save. */
export const useGuideContentStore = create<GuideContentState>((set, get) => ({
  edits: [],
  status: 'idle',
  load: async (force = false) => {
    if (get().status === 'loading' || (get().status === 'ready' && !force)) return;
    // A forced reload (after a save) keeps showing what is there until the new edits arrive.
    if (get().status === 'idle') set({ status: 'loading' });
    try {
      set({ edits: await guideService.getChapterOverrides(), status: 'ready' });
    } catch {
      // The guide must open even when the API does not: fall back to what is built in.
      set({ status: 'ready' });
    }
  },
}));

/**
 * The guide's chapters with the Super Admin's edits applied. `loading` is true
 * until the edits have been asked for, so a reader is never shown the built-in
 * wording for a moment and then the edited one.
 */
export function useGuideChapters({ includeHidden = false } = {}): { chapters: GuideChapter[]; loading: boolean } {
  const edits = useGuideContentStore((state) => state.edits);
  const status = useGuideContentStore((state) => state.status);
  const load = useGuideContentStore((state) => state.load);

  useEffect(() => {
    void load();
  }, [load]);

  const chapters = useMemo(() => {
    const merged = mergeChapters(builtInChapters, edits);
    return includeHidden ? merged : merged.filter((chapter) => !chapter.hidden);
  }, [edits, includeHidden]);

  return { chapters, loading: status !== 'ready' };
}
