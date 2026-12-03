import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

/* The picture is never drawn narrower than this. On a screen too short to fit it, the page grows
   past the screen and scrolls, rather than shrink the picture to a thumbnail. */
const MIN_PICTURE_WIDTH = 560;

interface Fit {
  /** Height the page may take: the main scroll area less its padding. */
  height: number;
  /** Width of the picture that leaves room, at that height, for everything above and below it. */
  pictureWidth: number;
}

/**
 * From xl the page is as tall as the screen and no taller, so the page itself never scrolls: the
 * list of videos scrolls inside its own column. The picture is sized from what is left of that
 * height once the page title, the part buttons and the text under the player (measured, since
 * titles and descriptions wrap) have taken theirs; MIN_PICTURE_WIDTH is the one case where the page
 * does scroll. `fit` is undefined below xl, where the page is one scrolling column. `ready` says the player is on screen, so there is something to measure.
 */
function useFitLayout(ready: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const info = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit>();
  useLayoutEffect(() => {
    const main = document.getElementById('main-content');
    if (!main) return;
    const wide = window.matchMedia('(min-width: 1280px)');
    const measure = () => {
      if (!wide.matches) return setFit(undefined);
      const style = getComputedStyle(main);
      const room = main.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const above = root.current && grid.current ? grid.current.offsetTop - root.current.offsetTop : 0;
      // 2px: the player's border.
      const around = above + (info.current?.offsetHeight ?? 0) + 2;
      const height = Math.max(room, around + Math.ceil((MIN_PICTURE_WIDTH * 9) / 16));
      const pictureWidth = Math.floor(((height - around) * 16) / 9);
      setFit((was) => (was && was.height === height && was.pictureWidth === pictureWidth ? was : { height, pictureWidth }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    if (info.current) observer.observe(info.current);
    return () => observer.disconnect();
  }, [ready]);
  return { root, grid, info, fit };
}

/**
 * The video guide for the Mahallu admin: one player, and beside it every video
 * grouped into its part, in the order the Super Admin numbered them. The part
 * buttons at the top narrow the list (and previous/next) to one part. The page
 * chrome is Malayalam, like the written guide.
 */
export default function VideoGuide() {
  const [groups, setGroups] = useState<GuideVideoGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  /* Play at once only when the viewer picked the video; never on arriving at the page. */
  const [autoPlay, setAutoPlay] = useState(false);
  /* The part whose videos are listed; null lists every part. */
  const [partId, setPartId] = useState<string | null>(null);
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

  const shownGroups = useMemo(() => (partId ? groups.filter((group) => group.id === partId) : groups), [groups, partId]);
  const entries = useMemo<Entry[]>(() => shownGroups.flatMap((group) => group.videos.map((video) => ({ group, video }))), [shownGroups]);
  const selectedId = params.get('v');
  const index = Math.max(0, entries.findIndex((entry) => entry.video.id === selectedId));
  const current = entries[index];
  const previous = entries[index - 1];
  const next = entries[index + 1];
  const { root, grid, info, fit } = useFitLayout(Boolean(current));

  const select = (entry: Entry, scroll = true) => {
    setAutoPlay(true);
    setParams({ v: entry.video.id }, { replace: true });
    // On a phone the list is below the player: bring the player back into view.
    if (scroll) player.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const selectPart = (group: GuideVideoGroup | null) => {
    setPartId(group ? group.id : null);
    // Picking a part loads its first video, unless the one on screen already belongs to it.
    if (group && current?.group.id !== group.id) {
      setAutoPlay(false);
      setParams({ v: group.videos[0].id }, { replace: true });
    }
  };

  const partButton = (active: boolean) =>
    cn(
      'inline-flex min-h-9 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      active
        ? 'border-primary bg-primary text-primary-foreground shadow-sm'
        : 'border-border bg-card text-foreground hover:border-primary/50 hover:bg-accent hover:text-accent-foreground'
    );

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div ref={root} className="guide-prose xl:flex xl:flex-col" lang="ml" style={fit ? { height: fit.height } : undefined}>
      <PageHeader
        title="വീഡിയോ ഗൈഡ്"
        description="ZAAD ഉപയോഗിക്കേണ്ട രീതി വീഡിയോകളിലൂടെ — ഭാഗം തിരിച്ച്, ക്രമത്തിൽ."
        className="mb-4 pb-4"
      />

      {loadError ? (
        <Alert variant="error" title="വീഡിയോകൾ ലഭിച്ചില്ല" action={{ label: 'വീണ്ടും ശ്രമിക്കുക', onClick: () => void load() }}>
          {loadError}
        </Alert>
      ) : !current ? (
        <Card padding="lg">
          <EmptyState icon={<RiFilmLine />} variant="info" title="വീഡിയോകൾ ഉടൻ ലഭ്യമാകും" description="വീഡിയോ ഗൈഡ് തയ്യാറായിക്കൊണ്ടിരിക്കുന്നു. അതുവരെ സൈഡ്‌ബാറിലെ User guide ഉപയോഗിക്കാം." />
        </Card>
      ) : (
        <>
          {/* One row that scrolls sideways on a phone, so six parts do not push the player off the screen. */}
          <div
            role="group"
            aria-label="ഭാഗങ്ങൾ"
            className="no-scrollbar -mx-1 mb-3 flex gap-2 overflow-x-auto px-1 py-1 sm:flex-wrap sm:overflow-visible"
          >
            <button type="button" aria-pressed={!partId} onClick={() => selectPart(null)} className={partButton(!partId)}>
              എല്ലാം
            </button>
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                aria-pressed={partId === group.id}
                onClick={() => selectPart(group)}
                className={partButton(partId === group.id)}
              >
                ഭാഗം {group.number}
                <span className="font-medium opacity-80">· {group.title}</span>
              </button>
            ))}
          </div>

          <div
            ref={grid}
            className="grid min-h-0 grid-cols-[minmax(0,1fr)] gap-6 xl:flex-1 xl:grid-rows-[minmax(0,1fr)]"
            // The picture is only as wide as its share of the screen height allows; the list takes the rest.
            style={fit ? { gridTemplateColumns: `minmax(0, ${fit.pictureWidth}px) minmax(22rem, 1fr)` } : undefined}
          >
            <div ref={player} className="no-scrollbar min-w-0 scroll-mt-4 xl:overflow-y-auto">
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

              {/* Measured by useFitLayout: its spacing is padding, so it counts towards the height. */}
              <div ref={info} className="pt-4">
                <p className="text-label font-semibold text-primary">
                  ഭാഗം {current.group.number} · {current.group.title}
                </p>
                <h2 className="mt-1 text-lg font-semibold text-foreground">
                  {current.video.number}. {current.video.title}
                </h2>
                {current.video.description && (
                  <p className="mt-2 max-w-3xl whitespace-pre-line text-sm text-foreground/90">{current.video.description}</p>
                )}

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
            </div>

            <nav aria-label="വീഡിയോകൾ" className="no-scrollbar min-w-0 space-y-5 xl:overflow-y-auto xl:overscroll-contain">
              {shownGroups.map((group) => (
                <section key={group.id} aria-labelledby={`video-part-${group.id}`}>
                  {/* Solid, so the rows scrolling under the pinned heading do not show through it. */}
                  <h3
                    id={`video-part-${group.id}`}
                    className="sticky top-0 z-10 rounded-md bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground"
                  >
                    <span className="font-bold text-primary">ഭാഗം {group.number}</span> · {group.title}
                  </h3>
                  {group.description && <p className="mt-1.5 px-1 text-label text-muted-foreground">{group.description}</p>}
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
        </>
      )}
    </div>
  );
}
