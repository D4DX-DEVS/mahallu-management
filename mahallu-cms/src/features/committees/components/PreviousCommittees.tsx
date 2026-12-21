import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiCalendar, FiChevronDown, FiEdit2, FiPlus, FiTrash2 } from 'react-icons/fi';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import Alert from '@/components/ui/Alert';
import ActionsMenu from '@/components/ui/ActionsMenu';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { SearchableSelectOption } from '@/components/ui/SearchableSelect';
import { ROUTES } from '@/constants/routes';
import { committeeService } from '@/services/committeeService';
import { Committee, CommitteeOfficeBearer } from '@/types';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { formatDate, toTitleCase } from '@/utils/format';
import { cn } from '@/utils/cn';
import PastCommitteeModal from './PastCommitteeModal';
import { ROLE_OPTIONS, SINGLE_HOLDER_ROLES, bearerName } from './officeBearers';

const ROLE_ORDER = ROLE_OPTIONS.map((option) => option.value);
const roleRank = (role: string) => {
  const index = ROLE_ORDER.indexOf(role);
  return index === -1 ? ROLE_ORDER.length : index;
};
const sortBearers = (bearers: CommitteeOfficeBearer[] = []) =>
  [...bearers].sort((a, b) => roleRank(a.role) - roleRank(b.role));

const termRange = (term: Committee) => {
  const start = term.termStartDate ? formatDate(term.termStartDate, 'd MMM yyyy') : 'Start not recorded';
  const end = term.termEndDate ? formatDate(term.termEndDate, 'd MMM yyyy') : 'End not recorded';
  return `${start} – ${end}`;
};

const termYears = (term: Committee) => {
  const start = term.termStartDate?.slice(0, 4);
  const end = term.termEndDate?.slice(0, 4);
  if (start && end) return start === end ? start : `${start}–${end}`;
  return start || end || '';
};

interface PreviousCommitteesProps {
  memberOptions: SearchableSelectOption[];
  /** Changes when a new term starts, so the list reloads. */
  refreshKey: number;
}

/** Earlier terms of the Mahallu committee, newest first, kept for reference. */
export default function PreviousCommittees({ memberOptions, refreshKey }: PreviousCommitteesProps) {
  const [terms, setTerms] = useState<Committee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Committee | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleting, setDeleting] = useState<Committee | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      setTerms(await committeeService.getMahalluHistory());
    } catch (err) {
      setLoadError(loadErrorMessage(err, 'previous committees'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const openAdd = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (term: Committee) => {
    setEditing(term);
    setModalOpen(true);
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      setDeleteBusy(true);
      await committeeService.deletePastMahallu(deleting.id);
      toast.success('Previous committee deleted');
      setDeleting(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err, { action: 'delete the previous committee' }));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <Card padding="lg">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Previous committees</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Earlier terms of the Mahallu committee, with their office bearers, kept for reference.
          </p>
        </div>
        <Button type="button" variant="outline" icon={<FiPlus />} onClick={openAdd}>
          Add previous committee
        </Button>
      </div>

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg bg-subtle" />
          ))}
        </div>
      ) : loadError ? (
        <Alert variant="error">{loadError}</Alert>
      ) : terms.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No previous committees yet. When you start a new term, the current committee moves here.
          <br />
          You can also add older committees by hand.
        </p>
      ) : (
        <ol className="relative space-y-4">
          {terms.map((term, index) => {
            const bearers = sortBearers(term.officeBearers);
            const keyBearers = bearers.filter((b) => SINGLE_HOLDER_ROLES.includes(b.role));
            const isOpen = expanded.has(term.id);
            const years = termYears(term);
            return (
              <li key={term.id} className="relative pl-8">
                {index < terms.length - 1 && (
                  <span aria-hidden className="absolute bottom-[-1rem] left-[7px] top-6 w-px bg-border" />
                )}
                <span
                  aria-hidden
                  className="absolute left-0 top-5 h-[15px] w-[15px] rounded-full border-2 border-primary/60 bg-background"
                />
                <div className="rounded-lg border border-border bg-subtle/30 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted-foreground">
                        {years && (
                          <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                            {years}
                          </span>
                        )}
                        <span className="whitespace-nowrap">{termRange(term)}</span>
                      </p>
                      <h3 className="mt-1.5 font-semibold text-foreground">{term.name}</h3>
                      {term.nameMl && (
                        <p className="font-malayalam text-sm text-muted-foreground">{term.nameMl}</p>
                      )}
                    </div>
                    <ActionsMenu
                      label={`Actions for ${term.name} ${years}`}
                      items={[
                        {
                          label: 'Edit',
                          icon: <FiEdit2 className="h-4 w-4" />,
                          onClick: () => openEdit(term),
                        },
                        {
                          label: 'Delete',
                          icon: <FiTrash2 className="h-4 w-4" />,
                          variant: 'danger',
                          onClick: () => setDeleting(term),
                          disabled: (term.meetingCount ?? 0) > 0,
                          disabledReason: 'This committee has meetings on record',
                        },
                      ]}
                    />
                  </div>

                  {keyBearers.length > 0 && (
                    <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
                      {keyBearers.map((bearer) => (
                        <div key={bearer.role} className="min-w-0">
                          <dt className="text-xs text-muted-foreground">{bearer.role}</dt>
                          <dd className="truncate text-sm font-medium text-foreground">
                            {toTitleCase(bearerName(bearer)) || '—'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    {bearers.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggle(term.id)}
                        aria-expanded={isOpen}
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {isOpen ? 'Hide office bearers' : `All office bearers (${bearers.length})`}
                        <FiChevronDown
                          className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-180')}
                        />
                      </button>
                    ) : (
                      <span className="text-muted-foreground">No office bearers recorded</span>
                    )}
                    {(term.meetingCount ?? 0) > 0 && (
                      <Link
                        to={ROUTES.COMMITTEES.DETAIL(term.id)}
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                      >
                        <FiCalendar className="h-3.5 w-3.5" />
                        {term.meetingCount} meeting{term.meetingCount === 1 ? '' : 's'}
                      </Link>
                    )}
                  </div>

                  {isOpen && (
                    <ul className="mt-3 divide-y divide-border rounded-md border border-border bg-background">
                      {bearers.map((bearer, i) => {
                        const member =
                          bearer.member && typeof bearer.member === 'object' ? bearer.member : null;
                        const detail = member
                          ? [member.familyName && toTitleCase(member.familyName), member.phone]
                              .filter(Boolean)
                              .join(' · ')
                          : 'Not in the member list';
                        return (
                          <li
                            key={`${bearer.role}-${i}`}
                            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2"
                          >
                            <span className="text-sm">
                              <span className="font-medium text-foreground">
                                {toTitleCase(bearerName(bearer)) || '—'}
                              </span>
                              {detail && <span className="ml-2 text-xs text-muted-foreground">{detail}</span>}
                            </span>
                            <span className="text-xs text-muted-foreground">{bearer.role}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <PastCommitteeModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        term={editing}
        memberOptions={memberOptions}
        onSaved={() => {
          setModalOpen(false);
          load();
        }}
      />

      <ConfirmDialog
        isOpen={!!deleting}
        title="Delete this previous committee?"
        message={
          deleting
            ? `${deleting.name} (${termRange(deleting)}) and its office bearers will be removed from the history.`
            : ''
        }
        confirmLabel="Delete committee"
        isLoading={deleteBusy}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  );
}
