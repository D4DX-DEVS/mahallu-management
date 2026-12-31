import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiPlus } from 'react-icons/fi';
import PageHeader from '@/components/layout/PageHeader';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import Table from '@/components/ui/Table';
import TableCard from '@/components/ui/TableCard';
import EmptyState from '@/components/ui/EmptyState';
import { TableColumn } from '@/types';
import { ROUTES } from '@/constants/routes';
import { electionService, Election } from '@/services/electionService';
import { loadErrorMessage } from '@/utils/errors';
import ElectionFormModal from '../components/ElectionFormModal';
import { formatWhen, rulesText, STATUS_LABEL, STATUS_VARIANT, timeLeft } from '../electionUtils';

/** Mahallu committee elections: drafts, open and past elections. */
export default function ElectionsList() {
  const navigate = useNavigate();
  const [elections, setElections] = useState<Election[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setElections(await electionService.list());
    } catch (err) {
      setError(loadErrorMessage(err, 'elections'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const columns: TableColumn<Election>[] = [
    {
      key: 'title',
      label: 'Election',
      render: (_v, row) => (
        <div>
          <div className="font-medium text-foreground">{row.title}</div>
          <div className="text-xs text-muted-foreground">Candidates: {rulesText(row.candidateRules)}</div>
        </div>
      ),
    },
    { key: 'slots', label: 'Slots', align: 'right' },
    {
      key: 'status',
      label: 'Status',
      render: (_v, row) => <Badge variant={STATUS_VARIANT[row.status]}>{STATUS_LABEL[row.status]}</Badge>,
    },
    {
      key: 'endsAt',
      label: 'Voting closes',
      priority: 'secondary',
      render: (_v, row) => (
        <div>
          <div className="text-sm text-foreground">{formatWhen(row.endsAt)}</div>
          {row.status === 'published' && <div className="text-xs text-success">{timeLeft(row.endsAt)}</div>}
        </div>
      ),
    },
    {
      key: 'votedCount',
      label: 'Voted',
      align: 'right',
      render: (_v, row) =>
        row.status === 'draft' ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span>
            {row.votedCount ?? 0} / {row.voterCount ?? 0}
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Elections"
        description="Elect the Mahallu committee. Family heads vote in the app; other members vote with the public link."
        actions={
          <Button icon={<FiPlus />} onClick={() => setCreating(true)}>
            New election
          </Button>
        }
      />
      <TableCard>
        {error ? (
          <EmptyState variant="error" entity="elections" description={error} action={{ label: 'Try again', onClick: load }} />
        ) : (
          <Table
            columns={columns}
            data={elections}
            isLoading={loading}
            entity="elections"
            rowKey={(row) => row.id}
            onRowClick={(row) => navigate(ROUTES.ELECTIONS.DETAIL(row.id))}
            emptyAction={{ label: 'New election', onClick: () => setCreating(true) }}
          />
        )}
      </TableCard>

      <ElectionFormModal
        isOpen={creating}
        onClose={() => setCreating(false)}
        onSaved={(saved) => {
          setCreating(false);
          navigate(ROUTES.ELECTIONS.DETAIL(saved.id));
        }}
      />
    </div>
  );
}
