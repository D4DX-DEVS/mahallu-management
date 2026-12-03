import type { GuideChapter, GuideSection } from './types';

/*
 * The guide ships inside the app (chapters, screenshots, indicator positions).
 * The Super Admin can edit a chapter's text; the API stores that edit and this
 * lays it over the built-in chapter. What an edit never changes is what makes a
 * chapter that chapter: its id, its group and its icon.
 *
 * Kept free of imports with side effects so it can be tested under plain Node.
 */

interface SectionEdit extends Omit<GuideSection, 'id'> {
  sectionId: string;
}

export interface ChapterEdit {
  chapterId: string;
  title: string;
  titleEn: string;
  summary: string;
  hidden: boolean;
  sections: SectionEdit[];
}

const present = <T,>(list: T[] | undefined): T[] | undefined => (list && list.length > 0 ? list : undefined);

export function applyEdit(chapter: GuideChapter, edit: ChapterEdit | undefined): GuideChapter {
  if (!edit) return chapter;
  return {
    ...chapter,
    title: edit.title || chapter.title,
    titleEn: edit.titleEn || chapter.titleEn,
    summary: edit.summary,
    hidden: edit.hidden,
    edited: true,
    sections: edit.sections.map(({ sectionId, menu, steps, points, ...rest }) => ({
      ...rest,
      id: sectionId,
      // An emptied list is "no list": the page tests these for presence.
      menu: present(menu),
      steps: present(steps),
      points: present(points),
    })),
  };
}

/** Built-in chapters with every edit applied, in the built-in order. */
export function mergeChapters(builtIn: GuideChapter[], edits: ChapterEdit[]): GuideChapter[] {
  const byId = new Map(edits.map((edit) => [edit.chapterId, edit]));
  return builtIn.map((chapter) => applyEdit(chapter, byId.get(chapter.id)));
}
