import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FiCheckCircle, FiChevronRight, FiCopy } from 'react-icons/fi';
import PageHeader from '@/components/layout/PageHeader';
import Card from '@/components/ui/Card';
import Badge from '@/components/ui/Badge';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { ROUTES } from '@/constants/routes';
import { memberElectionService, voteLinkFor, MyElection, MyElectionDetail } from '@/services/electionService';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import Ballot from '@/features/elections/components/Ballot';
import { formatWhen, STATUS_LABEL, STATUS_VARIANT, timeLeft } from '@/features/elections/electionUtils';

const stateBadge = (e: MyElection) =>
  e.hasVoted ? (
    <Badge variant="success">You voted</Badge>
  ) : e.canVote ? (
    <Badge variant="warning">Vote now</Badge>
  ) : (
    <Badge variant={STATUS_VARIANT[e.status]}>{STATUS_LABEL[e.status]}</Badge>
  );

/** Family head: the Mahallu's elections. */
export function MemberElectionsList() {
  const [elections, setElections] = useState<MyElection[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    memberElectionService
      .list()
      .then(setElections)
      .catch((err) => setError(loadErrorMessage(err, 'elections')));
  }, []);

  if (!elections && !error) return <PageSkeleton />;
  return (
    <div className="space-y-4">
      <PageHeader title="Elections" description="Vote for the Mahallu committee." />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : elections!.length === 0 ? (
        <EmptyState title="No elections" description="When your Mahallu opens an election, it shows here." />
      ) : (
        <div className="space-y-3">
          {elections!.map((e) => (
            <Link key={e.id} to={ROUTES.MEMBER.ELECTION(e.id)} className="block">
              <Card padding="lg" className="transition-colors hover:border-primary/40">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-base font-semibold text-foreground">{e.title}</h2>
                      {stateBadge(e)}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Choose {e.slots} · {e.status === 'published' ? `${timeLeft(e.endsAt)} (closes ${formatWhen(e.endsAt)})` : `Closed ${formatWhen(e.endsAt)}`}
                    </p>
                  </div>
                  <FiChevronRight className="h-5 w-5 flex-shrink-0 text-muted-foreground" />
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** Family head: one election, its ballot, and the link to share with family members who have no login. */
export function MemberElectionDetail() {
  const { id = '' } = useParams();
  const [election, setElection] = useState<MyElectionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    memberElectionService
      .get(id)
      .then(setElection)
      .catch((err) => setError(loadErrorMessage(err, 'election')));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!election && !error) return <PageSkeleton />;
  if (error || !election) {
    return (
      <div className="space-y-4">
        <PageHeader title="Election" />
        <Alert variant="error">{error}</Alert>
      </div>
    );
  }

  const link = election.voteUrl || voteLinkFor(election.publicCode);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Voting link copied');
    } catch {
      toast.error("We couldn't copy the link. Please select it and copy it.");
    }
  };

  const vote = async (candidateIds: string[]) => {
    try {
      await memberElectionService.vote(election.id, candidateIds);
      toast.success('Thank you. Your vote has been recorded.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err, { action: 'record your vote' }));
      throw err;
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={election.title} description={election.titleMl || undefined} />
      <Card padding="lg">
        <div className="flex flex-wrap items-center gap-2">
          {stateBadge(election)}
          <span className="text-sm text-muted-foreground">
            {election.status === 'published' ? `${timeLeft(election.endsAt)} · closes ${formatWhen(election.endsAt)}` : `Closed ${formatWhen(election.endsAt)}`}
          </span>
        </div>
        {election.description && <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{election.description}</p>}
        <p className="mt-2 text-sm text-foreground">
          Choose <strong>{election.slots}</strong> member{election.slots === 1 ? '' : 's'} for the Mahallu committee, one for every place. There are no
          nominations: every eligible member is on the list, except you: you can't choose yourself.
        </p>
        {election.status === 'published' && link && (
          <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium text-foreground">Family members without a login vote with this link</p>
            <p className="text-xs text-muted-foreground">They enter the Family ID, a family mobile number and their own date of birth.</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="flex-1 break-all rounded bg-background px-2 py-1.5 text-xs">{link}</code>
              <Button size="sm" variant="outline" icon={<FiCopy />} onClick={copy}>
                Copy
              </Button>
            </div>
          </div>
        )}
      </Card>

      {election.hasVoted ? (
        <Card padding="lg">
          <p className="mb-3 flex items-center gap-2 text-sm font-medium text-success">
            <FiCheckCircle className="h-4 w-4" /> You voted on {formatWhen(election.votedAt)}.
          </p>
          <Ballot candidates={election.candidates} families={election.families} slots={election.slots} onSubmit={async () => undefined} readOnlyChoices={election.myChoices} />
        </Card>
      ) : election.canVote ? (
        <Card padding="lg">
          <Ballot candidates={election.candidates} families={election.families} slots={election.slots} onSubmit={vote} />
        </Card>
      ) : (
        <Alert variant="info">
          {election.status !== 'published'
            ? 'Voting for this election has closed.'
            : 'You are not on the voter list for this election. Please contact your Mahallu office if you think this is wrong.'}
        </Alert>
      )}
    </div>
  );
}
