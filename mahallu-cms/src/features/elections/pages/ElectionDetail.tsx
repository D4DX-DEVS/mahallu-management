import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  FiAward,
  FiCheckCircle,
  FiClock,
  FiCopy,
  FiEdit2,
  FiLink,
  FiRefreshCw,
  FiSend,
  FiSlash,
  FiSmartphone,
  FiTrash2,
  FiUsers,
  FiXCircle,
} from 'react-icons/fi';
import PageHeader from '@/components/layout/PageHeader';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import Card from '@/components/ui/Card';
import Alert from '@/components/ui/Alert';
import StatCard from '@/components/ui/StatCard';
import Tabs from '@/components/ui/Tabs';
import Segmented from '@/components/ui/Segmented';
import Table from '@/components/ui/Table';
import Pagination from '@/components/ui/Pagination';
import Input from '@/components/ui/Input';
import AppSelect from '@/components/ui/AppSelect';
import EmptyState from '@/components/ui/EmptyState';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { TableColumn } from '@/types';
import { ROUTES } from '@/constants/routes';
import {
  electionService,
  voteLinkFor,
  CandidateResult,
  Election,
  ElectionResults,
  ElectionVoter,
  EligibilityStats,
  VoterPage,
} from '@/services/electionService';
import { fetchAllPages } from '@/services/api';
import { useDebounce } from '@/hooks/useDebounce';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { exportToCSV } from '@/utils/exportUtils';
import { toTitleCase } from '@/utils/format';
import ElectionFormModal from '../components/ElectionFormModal';
import AddToCommitteeModal from '../components/AddToCommitteeModal';
import { formatWhen, rulesText, STATUS_LABEL, STATUS_VARIANT, timeLeft } from '../electionUtils';

type Action = 'publish' | 'close' | 'cancel' | 'delete';

const ACTION_COPY: Record<Action, { title: string; message: string; consequence?: string; label: string; danger?: boolean }> = {
  publish: {
    title: 'Publish this election?',
    message: 'Voting opens now. The candidate and voter lists are fixed as of now, and family heads on the voter list are notified in the app.',
    consequence: "The slots and rules can't change after publishing.",
    label: 'Publish and open voting',
  },
  close: {
    title: 'Close voting now?',
    message: 'No more votes will be accepted. The result stays as it is now.',
    label: 'Close voting',
  },
  cancel: {
    title: 'Cancel this election?',
    message: 'Voting stops and the election is marked cancelled. Votes already cast are kept for the record.',
    consequence: "A cancelled election can't be reopened.",
    label: 'Cancel election',
    danger: true,
  },
  delete: {
    title: 'Delete this draft?',
    message: 'The draft election will be removed.',
    label: 'Delete draft',
    danger: true,
  },
};

const CHANNEL_LABEL = { app: 'App', link: 'Voting link' } as const;

/**
 * One election: its setup, the public voting link, live turnout, the ranked result (top `slots` elected) and
 * every voter's ballot. Winners are handed to the Mahallu committee page, where their positions are chosen.
 */
export default function ElectionDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [election, setElection] = useState<Election | null>(null);
  const [results, setResults] = useState<ElectionResults | null>(null);
  const [preview, setPreview] = useState<EligibilityStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('results');
  const [editing, setEditing] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [acting, setActing] = useState(false);
  const [addingToCommittee, setAddingToCommittee] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState('');

  const load = useCallback(
    async (quiet = false) => {
      try {
        if (quiet) setRefreshing(true);
        else setLoading(true);
        setLoadError(null);
        const e = await electionService.get(id);
        setElection(e);
        if (e.status === 'draft') {
          setResults(null);
          setPreview(await electionService.preview({ candidateRules: e.candidateRules, voterRules: e.voterRules }).catch(() => null));
        } else {
          setResults(await electionService.results(id));
        }
      } catch (err) {
        setLoadError(loadErrorMessage(err, 'election'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Keep turnout live while voting is open.
  useEffect(() => {
    if (election?.status !== 'published') return;
    const timer = window.setInterval(() => load(true), 30000);
    return () => window.clearInterval(timer);
  }, [election?.status, load]);

  const runAction = async () => {
    if (!action || !election) return;
    try {
      setActing(true);
      if (action === 'delete') {
        await electionService.remove(election.id);
        toast.success('Draft deleted');
        navigate(ROUTES.ELECTIONS.LIST);
        return;
      }
      const updated = await electionService[action](election.id);
      toast.success(action === 'publish' ? 'Election published. Voting is open.' : action === 'close' ? 'Voting closed' : 'Election cancelled');
      setElection(updated);
      setAction(null);
      await load(true);
    } catch (err) {
      toast.error(errorMessage(err, { action: `${ACTION_COPY[action].label.toLowerCase()}` }));
      setAction(null);
    } finally {
      setActing(false);
    }
  };

  const link = voteLinkFor(election?.publicCode);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Voting link copied');
    } catch {
      toast.error("We couldn't copy the link. Please select it and copy it.");
    }
  };

  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    const list = results?.candidates ?? [];
    return q ? list.filter((c) => [c.name, c.memberCode, c.familyName, c.familyCode].some((v) => v && v.toLowerCase().includes(q))) : list;
  }, [results, candidateSearch]);

  if (loading) return <PageSkeleton />;
  if (loadError || !election) {
    return (
      <div className="space-y-4">
        <PageHeader title="Election" />
        <Alert variant="error">{loadError || "We couldn't find that election."}</Alert>
      </div>
    );
  }

  const isDraft = election.status === 'draft';
  const isOpen = election.status === 'published';
  const isClosed = election.status === 'closed';
  const maxVotes = Math.max(1, ...(results?.candidates ?? []).map((c) => c.votes));

  const resultColumns: TableColumn<CandidateResult>[] = [
    { key: 'rank', label: '#', align: 'right', render: (v) => <span className="font-semibold text-muted-foreground">{v}</span> },
    {
      key: 'name',
      label: 'Member',
      render: (_v, c) => (
        <div>
          <div className="font-medium text-foreground">
            {toTitleCase(c.name)}
            {c.nameMl && <span className="ml-2 font-malayalam text-muted-foreground">{c.nameMl}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            {[c.memberCode, c.familyName && toTitleCase(c.familyName), c.familyCode, c.age != null ? `${c.age} yrs` : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
      ),
    },
    {
      key: 'votes',
      label: 'Votes',
      render: (_v, c) => (
        <div className="flex min-w-[10rem] items-center gap-2">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div className={`h-full rounded-full ${c.isWinner ? 'bg-success' : 'bg-primary/50'}`} style={{ width: `${(c.votes / maxVotes) * 100}%` }} />
          </div>
          <span className="w-10 text-right font-semibold text-foreground">{c.votes}</span>
          <span className="w-12 text-right text-xs text-muted-foreground">{c.percent}%</span>
        </div>
      ),
    },
    {
      key: 'isWinner',
      label: 'Result',
      render: (_v, c) =>
        c.isWinner ? (
          <Badge variant="success">
            {isOpen ? 'Leading' : 'Elected'}
            {c.tied ? ' (tied)' : ''}
          </Badge>
        ) : c.tied ? (
          <Badge variant="warning">Tied</Badge>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  const exportResults = () => {
    if (!results) return;
    exportToCSV(
      [
        { key: 'rank', label: 'Rank' },
        { key: 'name', label: 'Member' },
        { key: 'memberCode', label: 'Member ID' },
        { key: 'familyName', label: 'Family' },
        { key: 'familyCode', label: 'Family ID' },
        { key: 'votes', label: 'Votes' },
        { key: 'percent', label: '% of voters' },
        { key: 'result', label: 'Result' },
      ],
      results.candidates.map((c) => ({ ...c, result: c.isWinner ? (c.tied ? 'Elected (tied)' : 'Elected') : c.tied ? 'Tied' : '' })),
      `election-results-${election.title.replace(/\W+/g, '-').toLowerCase()}`
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={election.title}
        description={election.titleMl || undefined}
        icon={FiAward}
        actions={
          <div className="flex flex-wrap gap-2">
            {(isDraft || isOpen) && (
              <Button variant="outline" icon={<FiEdit2 />} onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {isDraft && (
              <>
                <Button variant="outline" icon={<FiTrash2 />} onClick={() => setAction('delete')}>
                  Delete
                </Button>
                <Button icon={<FiSend />} onClick={() => setAction('publish')}>
                  Publish
                </Button>
              </>
            )}
            {isOpen && (
              <>
                <Button variant="outline" icon={<FiSlash />} onClick={() => setAction('cancel')}>
                  Cancel election
                </Button>
                <Button icon={<FiXCircle />} onClick={() => setAction('close')}>
                  Close voting
                </Button>
              </>
            )}
            {isClosed && results && (
              <Button icon={<FiUsers />} onClick={() => setAddingToCommittee(true)} disabled={results.winners.length === 0}>
                Add to Mahallu committee
              </Button>
            )}
          </div>
        }
      />

      {/* Setup */}
      <Card padding="lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant={STATUS_VARIANT[election.status]}>{STATUS_LABEL[election.status]}</Badge>
              {isOpen && <span className="text-sm font-medium text-success">{timeLeft(election.endsAt)}</span>}
            </div>
            {election.description && <p className="max-w-3xl whitespace-pre-line text-sm text-muted-foreground">{election.description}</p>}
          </div>
          {!isDraft && (
            <Button variant="ghost" size="sm" icon={<FiRefreshCw />} onClick={() => load(true)} isLoading={refreshing}>
              Refresh
            </Button>
          )}
        </div>
        <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Members to elect</dt>
            <dd className="font-semibold text-foreground">{election.slots}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Voting closes</dt>
            <dd className="font-semibold text-foreground">{formatWhen(election.endsAt)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Who can be elected</dt>
            <dd className="font-semibold text-foreground">
              {rulesText(election.candidateRules)}
              {election.candidateCount != null && <span className="font-normal text-muted-foreground"> · {election.candidateCount} members</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Who can vote</dt>
            <dd className="font-semibold text-foreground">
              {rulesText(election.voterRules)}
              {election.voterCount != null && <span className="font-normal text-muted-foreground"> · {election.voterCount} members</span>}
            </dd>
          </div>
        </dl>

        {isOpen && link && (
          <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <FiLink className="h-4 w-4" /> Voting link for members without the app
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Share it on WhatsApp. Members open it, enter their Family ID, a family mobile number and their date of birth, and vote.
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <Input value={link} readOnly aria-label="Voting link" onFocus={(e) => e.target.select()} />
              <Button variant="outline" icon={<FiCopy />} onClick={copyLink}>
                Copy link
              </Button>
            </div>
          </div>
        )}
      </Card>

      {isDraft && (
        <Card padding="lg">
          <h2 className="text-base font-semibold text-foreground">Ready to publish?</h2>
          {preview ? (
            <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
              <li>
                <span className="font-semibold text-foreground">{preview.candidates}</span> members can be elected under the candidate rules.
              </li>
              <li>
                <span className="font-semibold text-foreground">{preview.voters}</span> members can vote ({preview.voterHeads} family heads in the app, the rest with the
                voting link).
              </li>
              {preview.votersWithoutDob > 0 && (
                <li className="text-warning">
                  {preview.votersWithoutDob} voter{preview.votersWithoutDob === 1 ? ' has' : 's have'} no date of birth on record: add it so they can use the voting link.
                </li>
              )}
              {preview.candidates < election.slots && (
                <li className="text-destructive">
                  There are {election.slots} slots but only {preview.candidates} members can be elected. Edit the election before publishing.
                </li>
              )}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Publishing fixes who can stand and vote as of that moment and opens voting.</p>
          )}
        </Card>
      )}

      {results && (
        <>
          {election.status === 'cancelled' && <Alert variant="warning">This election was cancelled. The votes below are kept for the record.</Alert>}
          {results.tieAtCutoff && (
            <Alert variant="warning">
              There is a tie for the last elected place. The members marked “tied” have the same number of votes: decide who joins the committee.
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard title="Voters" value={results.stats.voters} icon={<FiUsers className="h-5 w-5" />} />
            <StatCard title="Voted" value={results.stats.voted} tone="success" icon={<FiCheckCircle className="h-5 w-5" />} />
            <StatCard title="Not voted yet" value={results.stats.pending} tone={results.stats.pending > 0 && isOpen ? 'warning' : 'default'} icon={<FiClock className="h-5 w-5" />} />
            <StatCard title="Turnout" value={`${results.stats.turnout}%`} hint={results.stats.lastVoteAt ? `Last vote ${formatWhen(results.stats.lastVoteAt)}` : undefined} />
            <StatCard
              title="How they voted"
              value={`${results.stats.byChannel.app} app · ${results.stats.byChannel.link} link`}
              icon={<FiSmartphone className="h-5 w-5" />}
              hint={results.stats.voted > 0 ? `${results.stats.averageChoices} choices per ballot on average` : undefined}
            />
          </div>

          <Card padding="lg">
            <Tabs
              value={tab}
              onChange={setTab}
              items={[
                { value: 'results', label: 'Result', count: results.candidates.length },
                { value: 'voters', label: 'Voters', count: results.stats.voters },
              ]}
            />
            <div className="mt-4">
              {tab === 'results' ? (
                <div className="space-y-4">
                  {results.winners.length > 0 && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-foreground">
                        {isOpen ? 'Leading' : 'Elected'}: top {election.slots}
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {results.winners.map((w) => (
                          <span key={w.id} className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-3 py-1 text-sm text-success">
                            <span className="font-semibold">#{w.rank}</span> {toTitleCase(w.name)} · {w.votes}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="sm:w-80">
                      <Input value={candidateSearch} onChange={(e) => setCandidateSearch(e.target.value)} placeholder="Search candidates" aria-label="Search candidates" />
                    </div>
                    <Button variant="outline" size="sm" onClick={exportResults}>
                      Export result (CSV)
                    </Button>
                  </div>
                  <Table columns={resultColumns} data={filteredCandidates} rowKey={(c) => c.id} entity="candidates" sortable={false} />
                </div>
              ) : (
                <VotersPanel electionId={election.id} title={election.title} refreshKey={results.stats.voted} />
              )}
            </div>
          </Card>
        </>
      )}

      <ElectionFormModal
        isOpen={editing}
        onClose={() => setEditing(false)}
        election={election}
        onSaved={() => {
          setEditing(false);
          load(true);
        }}
      />

      {action && (
        <ConfirmDialog
          isOpen
          title={ACTION_COPY[action].title}
          message={ACTION_COPY[action].message}
          consequence={ACTION_COPY[action].consequence}
          confirmLabel={ACTION_COPY[action].label}
          variant={ACTION_COPY[action].danger ? 'danger' : 'primary'}
          isLoading={acting}
          onConfirm={runAction}
          onCancel={() => setAction(null)}
        />
      )}

      {results && (
        <AddToCommitteeModal
          isOpen={addingToCommittee}
          onClose={() => setAddingToCommittee(false)}
          electionTitle={election.title}
          slots={election.slots}
          candidates={results.candidates}
          tieAtCutoff={results.tieAtCutoff}
        />
      )}
    </div>
  );
}

/** Every voter: who voted (when, how, for whom) and who has not. */
function VotersPanel({ electionId, title, refreshKey }: { electionId: string; title: string; refreshKey: number }) {
  const [status, setStatus] = useState<'all' | 'voted' | 'pending'>('all');
  const [search, setSearch] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState<VoterPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const debouncedSearch = useDebounce(search, 300);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setData(await electionService.voters(electionId, { status, search: debouncedSearch || undefined, familyId: familyId || undefined, page, limit }));
    } catch (err) {
      setError(loadErrorMessage(err, 'voters'));
    } finally {
      setLoading(false);
    }
  }, [electionId, status, debouncedSearch, familyId, page, limit]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => setPage(1), [status, debouncedSearch, familyId]);

  const columns: TableColumn<ElectionVoter>[] = [
    {
      key: 'name',
      label: 'Voter',
      render: (_v, r) => (
        <div>
          <div className="font-medium text-foreground">
            {toTitleCase(r.name)}
            {r.isFamilyHead && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Family head</span>}
          </div>
          <div className="text-xs text-muted-foreground">{[r.memberCode, r.phone].filter(Boolean).join(' · ')}</div>
        </div>
      ),
    },
    {
      key: 'familyName',
      label: 'Family',
      priority: 'secondary',
      render: (_v, r) => (
        <div>
          <div className="text-sm text-foreground">{toTitleCase(r.familyName) || '—'}</div>
          {r.familyCode && <div className="text-xs text-muted-foreground">{r.familyCode}</div>}
        </div>
      ),
    },
    {
      key: 'voted',
      label: 'Status',
      render: (_v, r) =>
        r.voted ? (
          <div>
            <Badge variant="success">Voted</Badge>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {r.channel ? CHANNEL_LABEL[r.channel] : ''} · {formatWhen(r.votedAt)}
            </div>
          </div>
        ) : (
          <Badge variant="warning">Not voted</Badge>
        ),
    },
    {
      key: 'choices',
      label: 'Voted for',
      render: (_v, r) =>
        r.choices.length ? (
          <div className="flex max-w-md flex-wrap gap-1">
            {r.choices.map((c) => (
              <span key={c.id} className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                {toTitleCase(c.name)}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  const exportVoters = async () => {
    try {
      setExporting(true);
      const all = await fetchAllPages(async (params) => {
        const res = await electionService.voters(electionId, { status, search: debouncedSearch || undefined, familyId: familyId || undefined, ...params });
        return { data: res.data, pagination: res.pagination };
      });
      exportToCSV(
        [
          { key: 'name', label: 'Voter' },
          { key: 'memberCode', label: 'Member ID' },
          { key: 'familyName', label: 'Family' },
          { key: 'familyCode', label: 'Family ID' },
          { key: 'phone', label: 'Phone' },
          { key: 'statusText', label: 'Status' },
          { key: 'channelText', label: 'Voted through' },
          { key: 'votedAtText', label: 'Voted at' },
          { key: 'choicesText', label: 'Voted for' },
        ],
        all.map((r: ElectionVoter) => ({
          ...r,
          statusText: r.voted ? 'Voted' : 'Not voted',
          channelText: r.channel ? CHANNEL_LABEL[r.channel] : '',
          votedAtText: r.votedAt ? formatWhen(r.votedAt) : '',
          choicesText: r.choices.map((c) => c.name).join('; '),
        })),
        `election-voters-${title.replace(/\W+/g, '-').toLowerCase()}`
      );
    } catch (err) {
      toast.error(errorMessage(err, { action: 'export the voters' }));
    } finally {
      setExporting(false);
    }
  };

  const familyOptions = [
    { value: '', label: 'All families' },
    ...(data?.families ?? []).map((f) => ({ value: f.id, label: `${toTitleCase(f.name) || 'Family'}${f.code ? ` (${f.code})` : ''}` })),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <Segmented<'all' | 'voted' | 'pending'>
          value={status}
          onChange={setStatus}
          aria-label="Voter status"
          options={[
            { value: 'all', label: 'All', count: data?.counts.all },
            { value: 'voted', label: 'Voted', count: data?.counts.voted },
            { value: 'pending', label: 'Not voted', count: data?.counts.pending },
          ]}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="sm:w-64">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, ID, family, phone" aria-label="Search voters" />
          </div>
          <div className="sm:w-60">
            <AppSelect value={familyId} onChange={setFamilyId} options={familyOptions} />
          </div>
          <Button variant="outline" onClick={exportVoters} isLoading={exporting} loadingText="Exporting">
            Export (CSV)
          </Button>
        </div>
      </div>
      {error ? (
        <EmptyState variant="error" entity="voters" description={error} action={{ label: 'Try again', onClick: load }} />
      ) : (
        <>
          <Table columns={columns} data={data?.data ?? []} isLoading={loading} rowKey={(r) => r.memberId} entity="voters" sortable={false} />
          {data && data.pagination.total > 0 && (
            <Pagination
              currentPage={data.pagination.page}
              totalPages={data.pagination.totalPages}
              totalItems={data.pagination.total}
              itemsPerPage={data.pagination.limit}
              entity="voters"
              onPageChange={setPage}
              onItemsPerPageChange={(n) => {
                setLimit(n);
                setPage(1);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
