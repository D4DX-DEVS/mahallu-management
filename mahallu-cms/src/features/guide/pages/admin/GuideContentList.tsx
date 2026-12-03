import { Link } from 'react-router-dom';
import { RiArrowRightSLine } from 'react-icons/ri';
import PageHeader from '@/components/layout/PageHeader';
import { LoadingSpinner } from '@/components/ui';
import Badge from '@/components/ui/Badge';
import { ROUTES } from '@/constants/routes';
import { guideGroups } from '../../content';
import { useGuideChapters } from '../../content/useGuideChapters';

/** Super Admin: every chapter of the user guide, each opening in the editor. */
export default function GuideContentList() {
  const { chapters, loading } = useGuideChapters({ includeHidden: true });

  return (
    <div>
      <PageHeader
        title="Guide content"
        description="The Malayalam user guide that Mahallu admins read. Open a chapter to change its text, steps or screenshots. A saved change shows for every Mahallu at once."
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      ) : (
        <div className="space-y-8">
          {guideGroups.map((group) => {
            const groupChapters = chapters.filter((chapter) => chapter.group === group.id);
            if (groupChapters.length === 0) return null;
            return (
              <section key={group.id} aria-labelledby={`guide-admin-group-${group.id}`}>
                <h2 id={`guide-admin-group-${group.id}`} lang="ml" className="guide-prose mb-3 text-base font-semibold text-foreground">
                  {group.title}
                </h2>
                <ul className="m-0 list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-card p-0 shadow-sm">
                  {groupChapters.map((chapter) => {
                    const Icon = chapter.icon;
                    return (
                      <li key={chapter.id}>
                        <Link
                          to={ROUTES.ADMIN_GUIDE.CHAPTER(chapter.id)}
                          className="flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span aria-hidden="true" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Icon className="h-[18px] w-[18px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                                {String(chapters.indexOf(chapter) + 1).padStart(2, '0')}
                              </span>
                              <span lang="ml" className="guide-prose text-sm font-semibold text-foreground">
                                {chapter.title}
                              </span>
                              {chapter.edited && <Badge variant="info" size="sm">Edited</Badge>}
                              {chapter.hidden && <Badge variant="warning" size="sm">Hidden</Badge>}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {chapter.titleEn} · {chapter.sections.length} {chapter.sections.length === 1 ? 'section' : 'sections'}
                            </span>
                          </span>
                          <RiArrowRightSLine className="h-5 w-5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
