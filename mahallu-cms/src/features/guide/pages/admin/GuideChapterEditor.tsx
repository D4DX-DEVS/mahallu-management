import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import {
  RiAddLine,
  RiArrowDownLine,
  RiArrowDownSLine,
  RiArrowLeftLine,
  RiArrowUpLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiImageAddLine,
  RiRestartLine,
} from 'react-icons/ri';
import PageHeader from '@/components/layout/PageHeader';
import { Button, Card, Checkbox, Input, LoadingSpinner } from '@/components/ui';
import Alert from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import IconActionButton from '@/components/ui/IconActionButton';
import Textarea from '@/components/ui/Textarea';
import { ROUTES } from '@/constants/routes';
import { guideService, type GuideChapterPayload } from '@/services/guideService';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import { cn } from '@/utils/cn';
import { guideChapters as builtInChapters } from '../../content';
import shotsJson from '../../content/shots.json';
import type { GuideChapter } from '../../content/types';
import { useGuideChapters, useGuideContentStore } from '../../content/useGuideChapters';

const shots = shotsJson as Record<string, { marks: { n: number }[] }>;

/* A section while it is being edited: every field is a string so an input can hold it. */
interface SectionDraft {
  /** Stable React key; never sent. */
  key: string;
  sectionId: string;
  title: string;
  intro: string;
  /** Menu trail typed as "Community > Families". */
  menu: string;
  to: string;
  figure?: string;
  figureUrl?: string;
  caption: string;
  steps: string[];
  points: string[];
  tip: string;
  note: string;
  warn: string;
}

interface ChapterDraft {
  title: string;
  titleEn: string;
  summary: string;
  hidden: boolean;
  sections: SectionDraft[];
}

const toDraft = (chapter: GuideChapter): ChapterDraft => ({
  title: chapter.title,
  titleEn: chapter.titleEn,
  summary: chapter.summary,
  hidden: Boolean(chapter.hidden),
  sections: chapter.sections.map((section) => ({
    key: section.id,
    sectionId: section.id,
    title: section.title,
    intro: section.intro ?? '',
    menu: (section.menu ?? []).join(' > '),
    to: section.to ?? '',
    figure: section.figure,
    figureUrl: section.figureUrl,
    caption: section.caption ?? '',
    steps: [...(section.steps ?? [])],
    points: [...(section.points ?? [])],
    tip: section.tip ?? '',
    note: section.note ?? '',
    warn: section.warn ?? '',
  })),
});

const filled = (list: string[]) => list.map((item) => item.trim()).filter(Boolean);

const toPayload = (draft: ChapterDraft): GuideChapterPayload => ({
  title: draft.title.trim(),
  titleEn: draft.titleEn.trim(),
  summary: draft.summary.trim(),
  hidden: draft.hidden,
  sections: draft.sections.map((section) => ({
    sectionId: section.sectionId,
    title: section.title.trim(),
    intro: section.intro.trim(),
    menu: filled(section.menu.split('>')),
    to: section.to.trim(),
    // An uploaded screenshot replaces the built-in one; only one of the two is kept.
    figure: section.figureUrl ? undefined : section.figure,
    figureUrl: section.figureUrl,
    caption: section.caption.trim(),
    steps: filled(section.steps),
    points: filled(section.points),
    tip: section.tip.trim(),
    note: section.note.trim(),
    warn: section.warn.trim(),
  })),
});

const move = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
};

/* ------------------------------------------------------------ list editor */

interface ListEditorProps {
  label: string;
  addLabel: string;
  items: string[];
  onChange: (items: string[]) => void;
  /** Steps are numbered; the first `markedCount` of them point at a screenshot indicator. */
  numbered?: boolean;
  markedCount?: number;
}

function ListEditor({ label, addLabel, items, onChange, numbered, markedCount = 0 }: ListEditorProps) {
  const itemLabel = label.replace(/s$/, '');
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-foreground">{label}</p>
      {items.length > 0 && (
        <ol className="m-0 mb-2 list-none space-y-2 p-0">
          {items.map((item, index) => (
            <li key={index} className="flex items-start gap-2">
              {numbered && (
                <span
                  aria-hidden="true"
                  title={index < markedCount ? `Points at indicator ${index + 1} on the screenshot` : undefined}
                  className={cn(
                    'mt-2 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                    index < markedCount ? 'bg-primary text-primary-foreground' : 'border border-border bg-muted text-muted-foreground'
                  )}
                >
                  {index + 1}
                </span>
              )}
              <Textarea
                lang="ml"
                rows={2}
                value={item}
                aria-label={`${itemLabel} ${index + 1}`}
                wrapperClassName="min-w-0 flex-1"
                className="guide-prose"
                onChange={(event) => onChange(items.map((current, at) => (at === index ? event.target.value : current)))}
              />
              <div className="flex flex-shrink-0 items-center pt-1">
                <IconActionButton
                  label={`Move ${itemLabel.toLowerCase()} ${index + 1} up`}
                  icon={<RiArrowUpLine />}
                  variant="ghost"
                  disabled={index === 0}
                  onClick={() => onChange(move(items, index, index - 1))}
                />
                <IconActionButton
                  label={`Move ${itemLabel.toLowerCase()} ${index + 1} down`}
                  icon={<RiArrowDownLine />}
                  variant="ghost"
                  disabled={index === items.length - 1}
                  onClick={() => onChange(move(items, index, index + 1))}
                />
                <IconActionButton
                  label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`}
                  icon={<RiDeleteBinLine />}
                  variant="danger"
                  onClick={() => onChange(items.filter((_, at) => at !== index))}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      <Button type="button" variant="outline" size="sm" icon={<RiAddLine />} onClick={() => onChange([...items, ''])}>
        {addLabel}
      </Button>
    </div>
  );
}

/* --------------------------------------------------------- section editor */

interface SectionEditorProps {
  section: SectionDraft;
  number: number;
  total: number;
  /** The built-in screenshot of this section, when the shipped guide has one. */
  originalFigure?: string;
  open: boolean;
  onToggle: () => void;
  onChange: (change: Partial<SectionDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}

function SectionEditor({ section, number, total, originalFigure, open, onToggle, onChange, onMove, onRemove }: SectionEditorProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const markCount = !section.figureUrl && section.figure ? (shots[section.figure]?.marks.length ?? 0) : 0;
  const preview = section.figureUrl ?? (section.figure ? `/guide/${section.figure}.webp` : undefined);
  const canRestore = Boolean(originalFigure) && (Boolean(section.figureUrl) || section.figure !== originalFigure);
  const panelId = `section-panel-${section.key}`;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('That image is too large. Please choose an image under 5 MB.');
      return;
    }
    try {
      setUploading(true);
      onChange({ figureUrl: await guideService.uploadImage(file) });
    } catch (error) {
      toast.error(errorMessage(error, { action: 'upload the screenshot' }));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <Card padding="none">
      <div className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RiArrowDownSLine
            className={cn('h-5 w-5 flex-shrink-0 text-muted-foreground transition-transform', !open && '-rotate-90')}
            aria-hidden="true"
          />
          <span className="text-sm font-bold tabular-nums text-primary">{number}</span>
          <span lang="ml" className="guide-prose min-w-0 truncate text-sm font-semibold text-foreground">
            {section.title || 'Untitled section'}
          </span>
        </button>
        <div className="flex flex-shrink-0 items-center">
          <IconActionButton label={`Move section ${number} up`} icon={<RiArrowUpLine />} variant="ghost" disabled={number === 1} onClick={() => onMove(-1)} />
          <IconActionButton label={`Move section ${number} down`} icon={<RiArrowDownLine />} variant="ghost" disabled={number === total} onClick={() => onMove(1)} />
          <IconActionButton
            label={`Delete section ${number}`}
            icon={<RiDeleteBinLine />}
            variant="danger"
            disabled={total === 1}
            disabledReason="A chapter needs at least one section"
            onClick={onRemove}
          />
        </div>
      </div>

      {open && (
        <div id={panelId} className="space-y-5 border-t border-border px-4 py-5">
          <Input lang="ml" label="Section title" required value={section.title} onChange={(event) => onChange({ title: event.target.value })} className="guide-prose" />
          <Textarea lang="ml" label="Introduction" rows={3} value={section.intro} onChange={(event) => onChange({ intro: event.target.value })} className="guide-prose" />

          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Menu trail"
              value={section.menu}
              onChange={(event) => onChange({ menu: event.target.value })}
              placeholder="Community > Families"
              helperText="Where the page is in the sidebar, as the menu prints it. Separate levels with >."
            />
            <Input
              label="Page link"
              value={section.to}
              onChange={(event) => onChange({ to: event.target.value })}
              placeholder="/families"
              helperText="Shows an “open this page” button. Leave empty for none."
            />
          </div>

          <div>
            <p className="mb-1.5 text-sm font-medium text-foreground">Screenshot</p>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              {preview ? (
                <img src={preview} alt="" className="h-auto max-h-56 w-full max-w-[280px] rounded-lg border border-border bg-white object-contain object-top" />
              ) : (
                <div className="flex h-28 w-full max-w-[280px] items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 text-sm text-muted-foreground">
                  No screenshot
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    aria-label={`Screenshot for section ${number}`}
                    onChange={(event) => void upload(event.target.files?.[0])}
                  />
                  <Button type="button" variant="outline" size="sm" icon={<RiImageAddLine />} isLoading={uploading} loadingText="Uploading" onClick={() => fileInput.current?.click()}>
                    {preview ? 'Replace screenshot' : 'Add screenshot'}
                  </Button>
                  {preview && (
                    <Button type="button" variant="outline" size="sm" onClick={() => onChange({ figure: undefined, figureUrl: undefined })}>
                      Remove
                    </Button>
                  )}
                  {canRestore && (
                    <Button type="button" variant="ghost" size="sm" icon={<RiRestartLine />} onClick={() => onChange({ figure: originalFigure, figureUrl: undefined })}>
                      Restore original
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {section.figureUrl
                    ? 'An uploaded screenshot is shown as it is, without numbered indicators. JPEG, PNG or WebP, up to 5 MB.'
                    : markCount > 0
                      ? `This screenshot has ${markCount} numbered ${markCount === 1 ? 'indicator' : 'indicators'}: step 1 points at indicator 1, step 2 at indicator 2, and so on. Keep the first ${markCount} ${markCount === 1 ? 'step' : 'steps'} in order, or replace the screenshot.`
                      : 'JPEG, PNG or WebP, up to 5 MB.'}
                </p>
                <Input lang="ml" label="Caption" value={section.caption} onChange={(event) => onChange({ caption: event.target.value })} className="guide-prose" />
              </div>
            </div>
          </div>

          <ListEditor label="Steps" addLabel="Add step" numbered markedCount={markCount} items={section.steps} onChange={(steps) => onChange({ steps })} />
          <ListEditor label="Points" addLabel="Add point" items={section.points} onChange={(points) => onChange({ points })} />

          <div className="grid gap-4 lg:grid-cols-3">
            <Textarea lang="ml" label="Tip" rows={3} value={section.tip} onChange={(event) => onChange({ tip: event.target.value })} className="guide-prose" />
            <Textarea lang="ml" label="Note" rows={3} value={section.note} onChange={(event) => onChange({ note: event.target.value })} className="guide-prose" />
            <Textarea lang="ml" label="Warning" rows={3} value={section.warn} onChange={(event) => onChange({ warn: event.target.value })} className="guide-prose" />
          </div>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------- page */

/** Super Admin: edit one chapter of the user guide. */
export default function GuideChapterEditor() {
  const { chapterId } = useParams<{ chapterId: string }>();
  const { chapters, loading } = useGuideChapters({ includeHidden: true });
  const reload = useGuideContentStore((state) => state.load);
  const chapter = useMemo(() => chapters.find((item) => item.id === chapterId), [chapters, chapterId]);
  const builtIn = useMemo(() => builtInChapters.find((item) => item.id === chapterId), [chapterId]);

  const [draft, setDraft] = useState<ChapterDraft | null>(null);
  const [saved, setSaved] = useState('');
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [removing, setRemoving] = useState<SectionDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /* The draft follows the stored chapter: on first load, and again after a save or a reset. */
  useEffect(() => {
    if (loading || !chapter) return;
    const next = toDraft(chapter);
    setDraft(next);
    setSaved(JSON.stringify(next));
  }, [loading, chapter]);

  if (!loading && !chapter) return <Navigate to={ROUTES.ADMIN_GUIDE.CONTENT} replace />;
  if (loading || !chapter || !draft) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  const dirty = JSON.stringify(draft) !== saved;
  const setSection = (key: string, change: Partial<SectionDraft>) =>
    setDraft({ ...draft, sections: draft.sections.map((section) => (section.key === key ? { ...section, ...change } : section)) });
  const toggle = (key: string) =>
    setOpenKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const addSection = () => {
    const id = `${chapter.id}-s${Date.now().toString(36)}`;
    setDraft({
      ...draft,
      sections: [
        ...draft.sections,
        { key: id, sectionId: id, title: '', intro: '', menu: '', to: '', caption: '', steps: [], points: [], tip: '', note: '', warn: '' },
      ],
    });
    setOpenKeys((current) => new Set(current).add(id));
  };

  const save = async () => {
    const untitled = draft.sections.findIndex((section) => !section.title.trim());
    if (!draft.title.trim()) return setProblem('Please enter the chapter title.');
    if (untitled >= 0) {
      setOpenKeys((current) => new Set(current).add(draft.sections[untitled].key));
      return setProblem(`Please enter a title for section ${untitled + 1}.`);
    }
    try {
      setSaving(true);
      setProblem(null);
      await guideService.saveChapter(chapter.id, toPayload(draft));
      await reload(true);
      toast.success('Chapter saved. Mahallu admins now see this version.');
    } catch (error) {
      setProblem(errorMessage(error, { action: 'save the chapter' }));
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    try {
      setResetting(true);
      await guideService.resetChapter(chapter.id);
      await reload(true);
      setProblem(null);
      toast.success('The original chapter is back.');
    } catch (error) {
      toast.error(errorMessage(error, { action: 'reset the chapter' }));
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  };

  return (
    <div>
      <Link
        to={ROUTES.ADMIN_GUIDE.CONTENT}
        className="mb-4 inline-flex items-center gap-1.5 rounded-md text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RiArrowLeftLine className="h-4 w-4" aria-hidden="true" />
        All chapters
      </Link>

      <PageHeader
        icon={chapter.icon}
        eyebrow="Guide content"
        title={chapter.titleEn}
        description="Text is Malayalam. Wrap the name of a button or menu in **double asterisks** to show it as a label, for example **Save**."
        actions={
          <>
            {chapter.edited && <Badge variant="info">Edited</Badge>}
            <Link
              to={`${ROUTES.GUIDE}/${chapter.id}`}
              target="_blank"
              rel="noopener"
              className="inline-flex h-10 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-semibold text-foreground shadow-sm transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              View in guide
              <RiExternalLinkLine className="h-4 w-4" aria-hidden="true" />
            </Link>
            {chapter.edited && (
              <Button variant="outline" icon={<RiRestartLine />} onClick={() => setConfirmReset(true)} disabled={saving}>
                Reset to original
              </Button>
            )}
            <Button onClick={() => void save()} isLoading={saving} loadingText="Saving" disabled={!dirty}>
              Save changes
            </Button>
          </>
        }
      />

      {problem && (
        <Alert variant="error" title="This chapter was not saved" className="mb-5">
          {problem}
        </Alert>
      )}

      <div className="space-y-5">
        <Card padding="lg">
          <div className="grid gap-4 md:grid-cols-2">
            <Input lang="ml" label="Chapter title (Malayalam)" required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className="guide-prose" />
            <Input
              label="English title"
              value={draft.titleEn}
              onChange={(event) => setDraft({ ...draft, titleEn: event.target.value })}
              helperText="The module's name as the menu prints it."
            />
          </div>
          <Textarea lang="ml" label="Summary" rows={2} value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} wrapperClassName="mt-4" className="guide-prose" />
          <div className="mt-4">
            <Checkbox
              label="Hide this chapter from Mahallu admins"
              helperText="A hidden chapter stays here for editing but is left out of the guide."
              checked={draft.hidden}
              onChange={(event) => setDraft({ ...draft, hidden: event.target.checked })}
            />
          </div>
        </Card>

        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-foreground">Sections ({draft.sections.length})</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setOpenKeys(openKeys.size === draft.sections.length ? new Set() : new Set(draft.sections.map((section) => section.key)))}
          >
            {openKeys.size === draft.sections.length ? 'Collapse all' : 'Expand all'}
          </Button>
        </div>

        {draft.sections.map((section, index) => (
          <SectionEditor
            key={section.key}
            section={section}
            number={index + 1}
            total={draft.sections.length}
            originalFigure={builtIn?.sections.find((item) => item.id === section.sectionId)?.figure}
            open={openKeys.has(section.key)}
            onToggle={() => toggle(section.key)}
            onChange={(change) => setSection(section.key, change)}
            onMove={(by) => setDraft({ ...draft, sections: move(draft.sections, index, index + by) })}
            onRemove={() => setRemoving(section)}
          />
        ))}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" icon={<RiAddLine />} onClick={addSection}>
            Add section
          </Button>
          <Button onClick={() => void save()} isLoading={saving} loadingText="Saving" disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={Boolean(removing)}
        title="Delete section"
        message={`Delete the section “${removing?.title || 'Untitled section'}” from this chapter?`}
        consequence="It is removed when you save. Reset to original brings every built-in section back."
        confirmLabel="Delete section"
        variant="danger"
        onConfirm={() => {
          setDraft({ ...draft, sections: draft.sections.filter((section) => section.key !== removing?.key) });
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />

      <ConfirmDialog
        isOpen={confirmReset}
        title="Reset to original"
        message="Discard every edit of this chapter and show the built-in chapter again?"
        consequence="Edited text, added sections and replaced screenshots of this chapter are lost. This cannot be undone."
        confirmLabel="Reset chapter"
        variant="danger"
        isLoading={resetting}
        onConfirm={() => void reset()}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
