import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, mergeChapters, type ChapterEdit } from '../src/features/guide/content/merge.ts';
import { formatBytes, formatDuration, savedPercent } from '../src/features/guide/videoFormat.ts';

/*
 * A Super Admin's edit is laid over the built-in chapter. What must hold: the
 * text is replaced, the chapter keeps its identity (id, group, icon), and a
 * chapter nobody edited is passed through untouched.
 */

const Icon = () => null;
const builtIn = [
  {
    id: 'families',
    group: 'people' as const,
    title: 'കുടുംബങ്ങൾ',
    titleEn: 'Families',
    summary: 'original summary',
    icon: Icon,
    sections: [{ id: 'add', title: 'Add', figure: 'fam-create', steps: ['one', 'two'] }],
  },
  { id: 'members', group: 'people' as const, title: 'അംഗങ്ങൾ', titleEn: 'Members', summary: '', icon: Icon, sections: [] },
];

const edit: ChapterEdit = {
  chapterId: 'families',
  title: 'പുതിയ തലക്കെട്ട്',
  titleEn: 'Families',
  summary: 'new summary',
  hidden: true,
  sections: [
    { sectionId: 'add', title: 'Add a family', figureUrl: 'https://cdn.example/x.webp', steps: ['only step'], points: [], menu: [] },
    { sectionId: 'families-s1', title: 'New section' },
  ],
};

describe('guide edits', () => {
  test('an edit replaces the text and keeps the chapter identity', () => {
    const merged = applyEdit(builtIn[0], edit);
    assert.equal(merged.id, 'families');
    assert.equal(merged.group, 'people');
    assert.equal(merged.icon, Icon);
    assert.equal(merged.title, 'പുതിയ തലക്കെട്ട്');
    assert.equal(merged.summary, 'new summary');
    assert.equal(merged.hidden, true);
    assert.equal(merged.edited, true);
    assert.deepEqual(merged.sections.map((section) => section.id), ['add', 'families-s1']);
    assert.equal(merged.sections[0].figureUrl, 'https://cdn.example/x.webp');
    assert.deepEqual(merged.sections[0].steps, ['only step']);
  });

  test('an emptied list reads as no list, so the page does not draw an empty one', () => {
    const merged = applyEdit(builtIn[0], edit);
    assert.equal(merged.sections[0].points, undefined);
    assert.equal(merged.sections[0].menu, undefined);
  });

  test('chapters without an edit are untouched, and order is the built-in order', () => {
    const merged = mergeChapters(builtIn, [edit]);
    assert.deepEqual(merged.map((chapter) => chapter.id), ['families', 'members']);
    assert.equal(merged[1], builtIn[1]);
  });

  test('an edit for a chapter that no longer exists is ignored', () => {
    assert.deepEqual(mergeChapters(builtIn, [{ ...edit, chapterId: 'gone' }]), builtIn);
  });
});

describe('video guide formatting', () => {
  test('durations', () => {
    assert.equal(formatDuration(130), '2:10');
    assert.equal(formatDuration(5), '0:05');
    assert.equal(formatDuration(3725), '1:02:05');
    assert.equal(formatDuration(undefined), '');
  });

  test('sizes and savings', () => {
    assert.equal(formatBytes(9430220), '9.0 MB');
    assert.equal(formatBytes(2048), '2 KB');
    assert.equal(savedPercent(21788304, 9430220), 57);
    assert.equal(savedPercent(100, 120), 0);
  });
});
