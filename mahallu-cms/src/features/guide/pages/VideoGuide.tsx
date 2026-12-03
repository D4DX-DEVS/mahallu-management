import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RiArrowLeftLine, RiArrowRightLine, RiFilmLine, RiPlayFill } from 'react-icons/ri';
import PageHeader from '@/components/layout/PageHeader';
import { Button, Card, EmptyState, LoadingSpinner } from '@/components/ui';
import Alert from '@/components/ui/Alert';
import { guideService, type GuideVideo, type GuideVideoGroup } from '@/services/guideService';
import { cn } from '@/utils/cn';
import { loadErrorMessage } from '@/utils/errors';
import { formatDuration } from '../videoFormat';

interface Entry {
  group: GuideVideoGroup;
  video: GuideVideo;
}

/**
 * The video guide for the Mahallu admin: one player, and beside it every video
 * grouped into its part, in the order the Super Admin numbered them. The page
 * chrome is Malayalam, like the written guide.
 */
export default function VideoGuide() {
  const [groups, setGroups] = useState<GuideVideoGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  /* Play at once only when the viewer picked the video; never on arriving at the page. */
  const [autoPlay, setAutoPlay] = useState(false);
  const player = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      setLoading(true);
      // A Mahallu admin is only sent videos that can be played. The Super Admin, opening this page to
      // see what they see, is sent everything: leave out what is still compressing or failed.
      const playable = (await guideService.getVideoGuide())
        .map((group) => ({ ...group, videos: group.videos.filter((video) => video.url && (!video.status || video.status === 'ready')) }))
        .filter((group) => group.videos.length > 0);
      setGroups(playable);
      setLoadError(null);
    } catch (error) {
      setLoadError(loadErrorMessage(error, 'videos'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const entries = useMemo<Entry[]>(() => groups.flatMap((group) => group.videos.map((video) => ({ group, video }))), [groups]);
  const selectedId = params.get('v');
  const index = Math.max(0, entries.findIndex((entry) => entry.video.id === selectedId));
  const current = entries[index];
  const previous = entries[index - 1];
  const next = entries[index + 1];

  const select = (entry: Entry, scroll = true) => {
    setAutoPlay(true);
    setParams({ v: entry.video.id }, { replace: true });
    // On a phone the list is below the player: bring the player back into view.
    if (scroll) player.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="guide-prose" lang="ml">
      <PageHeader title="വീഡിയോ ഗൈഡ്" description="ZAAD ഉപയോഗിക്കേണ്ട രീതി വീഡിയോകളിലൂടെ — ഭാഗം തിരിച്ച്, ക്രമത്തിൽ." />

      {loadError ? (
        <Alert variant="error" title="വീഡിയോകൾ ലഭിച്ചില്ല" action={{ label: 'വീണ്ടും ശ്രമിക്കുക', onClick: () => void load() }}>
          {loadError}
        </Alert>
      ) : !current ? (
        <Card padding="lg">
          <EmptyState icon={<RiFilmLine />} variant="info" title="വീഡിയോകൾ ഉടൻ ലഭ്യമാകും" description="വീഡിയോ ഗൈഡ് തയ്യാറായിക്കൊണ്ടിരിക്കുന്നു. അതുവരെ സൈഡ്‌ബാറിലെ User guide ഉപയോഗിക്കാം." />
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div ref={player} className="min-w-0 scroll-mt-4">
            <div className="overflow-hidden rounded-lg border border-border bg-black shadow-sm">
              {/* Keyed by video: a new source gets a new element, so the old one stops loading at once.
                  preload="metadata" fetches only the index; the picture is streamed as it plays. */}
              <video
                key={current.video.id}
                src={current.video.url}
                poster={current.video.posterUrl}
                controls
                playsInline
                preload="metadata"
                autoPlay={autoPlay}
                onEnded={() => next && select(next, false)}
                className="aspect-video w-full bg-black"
              />
            </div>

            <div className="mt-4">
              <p className="text-label font-semibold text-primary">
                ഭാഗം {current.group.number} · {current.group.title}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-foreground">
                {current.video.number}. {current.video.title}
              </h2>
              {current.video.description && (
                <p className="mt-2 max-w-3xl whitespace-pre-line text-sm text-foreground/90">{current.video.description}</p>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <Button variant="outline" icon={<RiArrowLeftLine />} disabled={!previous} onClick={() => previous && select(previous)}>
                മുമ്പത്തേത്
              </Button>
              <span className="text-sm tabular-nums text-muted-foreground">
                {index + 1} / {entries.length}
              </span>
              <Button variant="outline" trailing={<RiArrowRightLine />} disabled={!next} onClick={() => next && select(next)}>
                അടുത്തത്
              </Button>
            </div>
          </div>

          <nav aria-label="വീഡിയോകൾ" className="min-w-0 space-y-5 xl:max-h-[calc(100vh-11rem)] xl:overflow-y-auto xl:pr-1">
            {groups.map((group) => (
              <section key={group.id} aria-labelledby={`video-part-${group.id}`}>
                <h3 id={`video-part-${group.id}`} className="text-sm font-semibold text-foreground">
                  <span className="text-primary">ഭാഗം {group.number}</span> · {group.title}
                </h3>
                {group.description && <p className="mt-0.5 text-label text-muted-foreground">{group.description}</p>}
                <ul className="m-0 mt-2 list-none space-y-1.5 p-0">
                  {group.videos.map((video) => {
                    const active = video.id === current.video.id;
                    return (
                      <li key={video.id}>
                        <button
                          type="button"
                          onClick={() => select({ group, video })}
                          aria-current={active ? 'true' : undefined}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            active ? 'border-primary/50 bg-primary/[0.06]' : 'border-border bg-card hover:border-primary/40 hover:bg-subtle'
                          )}
                        >
                          <span className="relative flex h-14 w-24 flex-shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                            {video.posterUrl ? (
                              <img src={video.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <RiFilmLine className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                            )}
                            {active && (
                              <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                                <RiPlayFill className="h-6 w-6 text-white" aria-hidden="true" />
                              </span>
                            )}
                            {video.durationSec ? (
                              <span className="absolute bottom-0.5 right-0.5 rounded-sm bg-black/75 px-1 text-xs font-medium tabular-nums text-white">
                                {formatDuration(video.durationSec)}
                              </span>
                            ) : null}
                          </span>
                          <span className="min-w-0 flex-1 text-sm">
                            <span className={cn('block font-semibold', active ? 'text-primary' : 'text-foreground')}>
                              {video.number}. {video.title}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
