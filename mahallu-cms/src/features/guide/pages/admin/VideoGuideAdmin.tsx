import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RiAddLine,
  RiDeleteBinLine,
  RiEditLine,
  RiErrorWarningLine,
  RiFilmLine,
  RiPlayFill,
  RiUploadCloud2Line,
} from 'react-icons/ri';
import PageHeader from '@/components/layout/PageHeader';
import { Button, Card, EmptyState, Input, LoadingSpinner, Modal, Select } from '@/components/ui';
import Alert from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import IconActionButton from '@/components/ui/IconActionButton';
import Textarea from '@/components/ui/Textarea';
import { guideService, type GuideVideo, type GuideVideoGroup } from '@/services/guideService';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { formatBytes, formatDuration, savedPercent } from '../../videoFormat';

const MAX_UPLOAD_MB = 500;
const nextNumber = (items: { number: number }[]) => Math.max(0, ...items.map((item) => item.number)) + 1;

type Dialog =
  | { kind: 'group'; group?: GuideVideoGroup }
  | { kind: 'upload'; group: GuideVideoGroup }
  | { kind: 'video'; group: GuideVideoGroup; video: GuideVideo }
  | { kind: 'play'; video: GuideVideo }
  | { kind: 'delete-group'; group: GuideVideoGroup }
  | { kind: 'delete-video'; video: GuideVideo };

/* ------------------------------------------------------------ part dialog */

function GroupDialog({ group, groups, onClose, onSaved }: { group?: GuideVideoGroup; groups: GuideVideoGroup[]; onClose: () => void; onSaved: () => void }) {
  const [number, setNumber] = useState(String(group?.number ?? nextNumber(groups)));
  const [title, setTitle] = useState(group?.title ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async () => {
    if (!title.trim()) return setProblem('Please enter the part title.');
    if (!/^\d+$/.test(number) || Number(number) < 1) return setProblem('Please enter a part number of 1 or more.');
    const payload = { number: Number(number), title: title.trim(), description: description.trim() };
    try {
      setSaving(true);
      if (group) await guideService.updateGroup(group.id, payload);
      else await guideService.createGroup(payload);
      toast.success(group ? 'Part saved.' : 'Part created.');
      onSaved();
    } catch (error) {
      setProblem(errorMessage(error, { action: 'save the part' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={group ? 'Edit part' : 'New part'}
      description="A part groups related videos, like a chapter. Mahallu admins see parts in number order."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} isLoading={saving} loadingText="Saving">
            {group ? 'Save part' : 'Create part'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {problem && <Alert variant="error">{problem}</Alert>}
        <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <Input label="Part number" type="number" min={1} required value={number} onChange={(event) => setNumber(event.target.value)} />
          <Input label="Part title" required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Families and members" />
        </div>
        <Textarea label="Description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} helperText="Optional. Shown under the part title." />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------- upload dialog */

function UploadDialog({ group, onClose, onUploaded }: { group: GuideVideoGroup; onClose: () => void; onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [number, setNumber] = useState(String(nextNumber(group.videos)));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const uploading = progress !== null;

  const choose = (chosen: File | undefined) => {
    setProblem(null);
    if (!chosen) return setFile(null);
    if (chosen.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setFile(null);
      return setProblem(`That video is too large. Please choose a video under ${MAX_UPLOAD_MB} MB.`);
    }
    setFile(chosen);
    // The file name is usually the topic: a starting point for the title, never a replacement for one already typed.
    if (!title.trim()) setTitle(chosen.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());
  };

  const upload = async () => {
    if (!file) return setProblem('Please choose the video file.');
    if (!title.trim()) return setProblem('Please enter the video title.');
    if (!/^\d+$/.test(number) || Number(number) < 1) return setProblem('Please enter a video number of 1 or more.');
    try {
      setProblem(null);
      setProgress(0);
      await guideService.uploadVideo(group.id, file, { number: Number(number), title: title.trim(), description: description.trim() }, setProgress);
      toast.success('Video uploaded. It is being compressed and will be ready in a minute or two.');
      onUploaded();
    } catch (error) {
      setProblem(errorMessage(error, { action: 'upload the video' }));
      setProgress(null);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      disableBackdropClose={uploading}
      title="Upload video"
      description={`To Part ${group.number}: ${group.title}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={uploading}>
            Cancel
          </Button>
          <Button onClick={() => void upload()} isLoading={uploading} loadingText={`Uploading ${progress ?? 0}%`} icon={<RiUploadCloud2Line />}>
            Upload
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {problem && <Alert variant="error">{problem}</Alert>}
        <div>
          <label htmlFor="guide-video-file" className="mb-1.5 block text-sm font-medium text-foreground">
            Video file
          </label>
          <input
            id="guide-video-file"
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv"
            disabled={uploading}
            onChange={(event) => choose(event.target.files?.[0])}
            className="block w-full rounded-md border border-border bg-card text-sm text-foreground file:mr-3 file:border-0 file:bg-muted file:px-3 file:py-2.5 file:text-sm file:font-semibold file:text-foreground"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            MP4, MOV or WebM, up to {MAX_UPLOAD_MB} MB{file ? ` · ${formatBytes(file.size)} selected` : ''}. The video is compressed after upload so it
            plays without buffering; the picture quality stays the same.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <Input label="Video number" type="number" min={1} required disabled={uploading} value={number} onChange={(event) => setNumber(event.target.value)} />
          <Input label="Video title" required disabled={uploading} value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <Textarea label="Description" rows={3} disabled={uploading} value={description} onChange={(event) => setDescription(event.target.value)} helperText="Optional. Shown under the video while it plays." />
        {uploading && (
          <div
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress ?? 0}
            className="h-2 w-full overflow-hidden rounded-full bg-primary/15"
          >
            <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${progress ?? 0}%` }} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------ video edit dialog */

function VideoDialog({ group, video, groups, onClose, onSaved }: { group: GuideVideoGroup; video: GuideVideo; groups: GuideVideoGroup[]; onClose: () => void; onSaved: () => void }) {
  const [groupId, setGroupId] = useState(group.id);
  const [number, setNumber] = useState(String(video.number));
  const [title, setTitle] = useState(video.title);
  const [description, setDescription] = useState(video.description ?? '');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async () => {
    if (!title.trim()) return setProblem('Please enter the video title.');
    if (!/^\d+$/.test(number) || Number(number) < 1) return setProblem('Please enter a video number of 1 or more.');
    try {
      setSaving(true);
      await guideService.updateVideo(video.id, { number: Number(number), title: title.trim(), description: description.trim(), groupId });
      toast.success('Video saved.');
      onSaved();
    } catch (error) {
      setProblem(errorMessage(error, { action: 'save the video' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Edit video"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} isLoading={saving} loadingText="Saving">
            Save video
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {problem && <Alert variant="error">{problem}</Alert>}
        <Select
          label="Part"
          value={groupId}
          onChange={(event) => setGroupId(event.target.value)}
          options={groups.map((item) => ({ value: item.id, label: `Part ${item.number}: ${item.title}` }))}
          helperText="Choose another part to move the video there."
        />
        <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <Input label="Video number" type="number" min={1} required value={number} onChange={(event) => setNumber(event.target.value)} />
          <Input label="Video title" required value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <Textarea label="Description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- one row */

function VideoRow({ video, onPlay, onEdit, onDelete }: { video: GuideVideo; onPlay: () => void; onEdit: () => void; onDelete: () => void }) {
  const saved = savedPercent(video.originalBytes, video.bytes);
  const ready = video.status === 'ready';
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <button
          type="button"
          onClick={onPlay}
          disabled={!ready}
          aria-label={`Play ${video.title}`}
          className="group relative flex h-16 w-28 flex-shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        >
          {video.posterUrl ? (
            <img src={video.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <RiFilmLine className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
          {ready && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <RiPlayFill className="h-7 w-7 text-white" aria-hidden="true" />
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-foreground">
            <span className="tabular-nums text-muted-foreground">{video.number}.</span>
            <span className="min-w-0 break-words">{video.title}</span>
            {video.status === 'processing' && (
              <Badge variant="info" size="sm">Compressing…</Badge>
            )}
            {video.status === 'failed' && <Badge variant="danger" size="sm">Failed</Badge>}
          </p>
          {video.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{video.description}</p>}
          {video.status === 'failed' ? (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-destructive">
              <RiErrorWarningLine className="mt-px h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              {video.error || 'This video could not be processed.'} Delete it and upload the file again.
            </p>
          ) : video.status === 'processing' ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Uploaded {formatBytes(video.originalBytes)}. Compressing now; Mahallu admins see it once it is ready.
            </p>
          ) : (
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              {[
                formatDuration(video.durationSec),
                video.height ? `${video.height}p` : '',
                formatBytes(video.bytes),
                saved > 0 ? `${saved}% smaller than the ${formatBytes(video.originalBytes)} upload` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-shrink-0 items-center self-end sm:self-center">
        <IconActionButton label={`Edit ${video.title}`} icon={<RiEditLine />} variant="edit" onClick={onEdit} />
        <IconActionButton label={`Delete ${video.title}`} icon={<RiDeleteBinLine />} variant="danger" onClick={onDelete} />
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------- page */

/** Super Admin: the video guide's parts and videos. */
export default function VideoGuideAdmin() {
  const [groups, setGroups] = useState<GuideVideoGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const data = await guideService.getVideoGuide();
      if (!mounted.current) return;
      setGroups(data);
      setLoadError(null);
    } catch (error) {
      // A failed background refresh keeps what is on screen; only the first load reports it.
      if (mounted.current && !quiet) setLoadError(loadErrorMessage(error, 'videos'));
    } finally {
      if (mounted.current && !quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  /* Compression runs on the server after the upload: refresh until nothing is in progress. */
  const processing = groups.some((group) => group.videos.some((video) => video.status === 'processing'));
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => void load(true), 4000);
    return () => window.clearInterval(timer);
  }, [processing, load]);

  const done = () => {
    setDialog(null);
    void load(true);
  };

  const confirmDelete = async () => {
    if (dialog?.kind !== 'delete-group' && dialog?.kind !== 'delete-video') return;
    try {
      setDeleting(true);
      if (dialog.kind === 'delete-group') await guideService.deleteGroup(dialog.group.id);
      else await guideService.deleteVideo(dialog.video.id);
      toast.success(dialog.kind === 'delete-group' ? 'Part deleted.' : 'Video deleted.');
      done();
    } catch (error) {
      toast.error(errorMessage(error, { action: dialog.kind === 'delete-group' ? 'delete the part' : 'delete the video' }));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Guide videos"
        description="The video guide Mahallu admins watch. Group videos into parts; each video is compressed after upload so it plays without buffering."
        actions={
          <Button icon={<RiAddLine />} onClick={() => setDialog({ kind: 'group' })}>
            New part
          </Button>
        }
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      ) : loadError ? (
        <Alert variant="error" title="Couldn't load the videos" action={{ label: 'Try again', onClick: () => void load() }}>
          {loadError}
        </Alert>
      ) : groups.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<RiFilmLine />}
            title="No parts yet"
            description="Create the first part, then upload its videos. A part is a group of related videos, such as “Families and members”."
            action={{ label: 'New part', onClick: () => setDialog({ kind: 'group' }) }}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <Card key={group.id} padding="none">
              <div className="flex flex-col gap-3 border-b border-border px-4 py-3.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold text-foreground">
                    <span className="text-primary">Part {group.number}</span> · {group.title}
                  </h2>
                  {group.description && <p className="mt-0.5 text-sm text-muted-foreground">{group.description}</p>}
                </div>
                <div className="flex flex-shrink-0 items-center gap-1">
                  <Button size="sm" variant="outline" icon={<RiUploadCloud2Line />} onClick={() => setDialog({ kind: 'upload', group })}>
                    Upload video
                  </Button>
                  <IconActionButton label={`Edit part ${group.number}`} icon={<RiEditLine />} variant="edit" onClick={() => setDialog({ kind: 'group', group })} />
                  <IconActionButton
                    label={`Delete part ${group.number}`}
                    icon={<RiDeleteBinLine />}
                    variant="danger"
                    disabled={group.videos.length > 0}
                    disabledReason="Move or delete this part's videos first"
                    onClick={() => setDialog({ kind: 'delete-group', group })}
                  />
                </div>
              </div>
              {group.videos.length === 0 ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">No videos in this part yet. Mahallu admins see a part once it has a video that is ready.</p>
              ) : (
                <ul className="m-0 list-none divide-y divide-border p-0">
                  {group.videos.map((video) => (
                    <VideoRow
                      key={video.id}
                      video={video}
                      onPlay={() => setDialog({ kind: 'play', video })}
                      onEdit={() => setDialog({ kind: 'video', group, video })}
                      onDelete={() => setDialog({ kind: 'delete-video', video })}
                    />
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}

      {dialog?.kind === 'group' && <GroupDialog group={dialog.group} groups={groups} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'upload' && <UploadDialog group={dialog.group} onClose={() => setDialog(null)} onUploaded={done} />}
      {dialog?.kind === 'video' && <VideoDialog group={dialog.group} video={dialog.video} groups={groups} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'play' && (
        <Modal isOpen onClose={() => setDialog(null)} title={dialog.video.title} size="xl" showCloseButton>
          <video src={dialog.video.url} poster={dialog.video.posterUrl} controls autoPlay playsInline className="aspect-video w-full rounded-md bg-black" />
        </Modal>
      )}

      <ConfirmDialog
        isOpen={dialog?.kind === 'delete-group' || dialog?.kind === 'delete-video'}
        title={dialog?.kind === 'delete-group' ? 'Delete part' : 'Delete video'}
        message={
          dialog?.kind === 'delete-group'
            ? `Delete Part ${dialog.group.number}: ${dialog.group.title}?`
            : dialog?.kind === 'delete-video'
              ? `Delete the video “${dialog.video.title}”?`
              : ''
        }
        consequence={dialog?.kind === 'delete-video' ? 'The video file is removed for every Mahallu. This cannot be undone.' : undefined}
        confirmLabel="Delete"
        variant="danger"
        isLoading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
