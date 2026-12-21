import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { FiEdit2, FiArrowLeft, FiAward, FiCalendar, FiTrash2 } from 'react-icons/fi';
import Card from '@/components/ui/Card';
import TableCard from '@/components/ui/TableCard';
import Button from '@/components/ui/Button';
import { PageSkeleton } from '@/components/ui/Skeleton';
import Modal from '@/components/ui/Modal';
import Table from '@/components/ui/Table';
import { TableColumn } from '@/types';
import { Committee, Member } from '@/types';
import { ROUTES } from '@/constants/routes';
import { committeeService } from '@/services/committeeService';
import { formatDate } from '@/utils/format';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import PageHeader from '@/components/layout/PageHeader';
import { toTitleCase } from '@/utils/format';
import StatusBadge from '@/components/ui/StatusBadge';

export default function CommitteeDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [committee, setCommittee] = useState<Committee | null>(null);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (id) {
      fetchCommittee();
      fetchMeetings();
    }
  }, [id]);

  const fetchCommittee = async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const data = await committeeService.getById(id);
      setCommittee(data);
    } catch (err: any) {
      setError(loadErrorMessage(err, 'committee'));
      console.error('Error fetching committee:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchMeetings = async () => {
    if (!id) return;
    try {
      const data = await committeeService.getMeetings(id);
      setMeetings(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Error fetching meetings:', err);
      setMeetings([]);
    }
  };

  if (loading) {
    return <PageSkeleton />;
  }

  if (error || !committee) {
    return (
      <div className="text-center py-10">
        <p className="text-red-600 dark:text-red-400">{error || 'Committee not found'}</p>
        <Link to={ROUTES.COMMITTEES.LIST} className="mt-4 inline-block">
          <Button variant="outline">Back to Committees</Button>
        </Link>
      </div>
    );
  }

  const handleDelete = async () => {
    if (!id) return;
    try {
      setDeleting(true);
      await committeeService.delete(id);
      navigate(ROUTES.COMMITTEES.LIST);
    } catch (err: any) {
      setError(errorMessage(err, { action: 'delete committee' }));
      setDeleting(false);
    }
  };

  const memberColumns: TableColumn<Member>[] = [
    { key: 'name', label: 'Name', width: '6.75rem', render: (v) => <span>{toTitleCase(v)}</span> },
    { key: 'familyName', label: 'Family', width: '7.25rem', render: (v) => toTitleCase(v) },
    { key: 'phone', label: 'Phone', width: '6.75rem' },
  ];

  // Earlier Mahallu committee terms are edited and deleted only from the Mahallu committee page.
  const isPastTerm = committee.kind === 'mahallu_past';

  return (
    <div className="space-y-4">
      <PageHeader
        description={isPastTerm ? 'Previous Mahallu committee term' : 'Committee Details'}
        title={toTitleCase(committee.name)}
        breadcrumbs={[{ label: 'Committees', path: ROUTES.COMMITTEES.LIST }]}
      />

      <div className="flex gap-2 items-center justify-between">
        <div className="flex gap-2 items-center">
          <Link to={ROUTES.COMMITTEES.LIST}>
            <Button variant="outline" icon={<FiArrowLeft />} collapseLabel>Back</Button>
          </Link>
          {isPastTerm ? (
            <Link to={ROUTES.COMMITTEES.MAHALLU}>
              <Button icon={<FiAward />} collapseLabel>Mahallu committee</Button>
            </Link>
          ) : (
            <Link to={`/committees/${committee.id}/edit`}>
              <Button icon={<FiEdit2 />} collapseLabel>Edit</Button>
            </Link>
          )}
          <Link to={`/committees/${committee.id}/meetings`}>
            <Button variant="outline" icon={<FiCalendar />} collapseLabel>Meetings</Button>
          </Link>
          {!isPastTerm && (
            <Button variant="danger" onClick={() => setShowDeleteModal(true)} icon={<FiTrash2 />} collapseLabel>Delete</Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          {/* No heading here — these are just the committee's own record fields,
              distinct enough from the Statistics card beside them (which holds
              aggregate counts, not record fields) to not need one of its own. */}
          <div className="space-y-3">
            <div>
              <p className="text-sm text-gray-500 dark:text-gray-400">Name</p>
              <p className="text-base font-medium text-gray-900 dark:text-gray-100">{toTitleCase(committee.name)}</p>
            </div>
            {(committee as any).nameMl && (
              <div>
                <p className="text-sm text-gray-500 dark:text-gray-400">Name (Malayalam)</p>
                <p className="text-base text-gray-900 dark:text-gray-100 font-malayalam">{(committee as any).nameMl}</p>
              </div>
            )}
            {committee.description && (
              <div>
                <p className="text-sm text-gray-500 dark:text-gray-400">Description</p>
                <p className="text-base text-gray-900 dark:text-gray-100">{committee.description}</p>
              </div>
            )}
            {(committee as any).descriptionMl && (
              <div>
                <p className="text-sm text-gray-500 dark:text-gray-400">Description (Malayalam)</p>
                <p className="text-base text-gray-900 dark:text-gray-100 font-malayalam">
                  {(committee as any).descriptionMl}
                </p>
              </div>
            )}
            {((committee as any).termStartDate || (committee as any).termEndDate) && (
              <div>
                <p className="text-sm text-gray-500 dark:text-gray-400">Term</p>
                <p className="text-base text-gray-900 dark:text-gray-100">
                  {(committee as any).termStartDate ? formatDate((committee as any).termStartDate) : '—'}
                  {' to '}
                  {(committee as any).termEndDate ? formatDate((committee as any).termEndDate) : '—'}
                </p>
              </div>
            )}
            {(committee as any).maxTermYears && (
              <div>
                <p className="text-sm text-gray-500 dark:text-gray-400">Max Term (years)</p>
                <p className="text-base text-gray-900 dark:text-gray-100">{(committee as any).maxTermYears}</p>
              </div>
            )}
            <div>
              <p className="text-sm text-gray-500 dark:text-gray-400">Status</p>
              <StatusBadge status={committee.status || 'active'} />
            </div>
            <div>
              <p className="text-sm text-gray-500 dark:text-gray-400">Created</p>
              <p className="text-base text-gray-900 dark:text-gray-100">{formatDate(committee.createdAt)}</p>
            </div>
          </div>
        </Card>

        <Card>
          <h2 className="text-lg font-semibold mb-3 text-foreground">Statistics</h2>
          <div className="space-y-3">
            <div>
              <p className="text-label font-medium text-muted-foreground">Total Members</p>
              <p className="text-2xl font-semibold leading-tight tabular-nums tracking-tight text-foreground">
                {Array.isArray(committee.members) ? committee.members.length : 0}
              </p>
            </div>
            <div>
              <p className="text-label font-medium text-muted-foreground">Total Meetings</p>
              <p className="text-2xl font-semibold leading-tight tabular-nums tracking-tight text-foreground">{meetings.length}</p>
            </div>
          </div>
        </Card>
      </div>

      {Array.isArray(committee.members) && committee.members.length > 0 && (
        <TableCard>
          <h2 className="text-lg font-semibold mb-3 text-foreground">Members</h2>
          <Table
            fixedLayout
            striped
            columns={memberColumns}
            data={committee.members as Member[]}
            emptyMessage="No members assigned"
          />
        </TableCard>
      )}

      {meetings.length > 0 && (
        <Card>
          <h2 className="text-lg font-semibold mb-3 text-foreground">Recent Meetings</h2>
          <div className="space-y-2">
            {meetings.slice(0, 5).map((meeting: any, index: number) => (
              <div
                key={meeting.id || index}
                className="p-3 border border-gray-200 dark:border-gray-700 rounded-lg"
              >
                <p className="font-medium text-gray-900 dark:text-gray-100">{meeting.title ? toTitleCase(meeting.title) : 'Meeting'}</p>
                {meeting.date && (
                  <p className="text-sm text-gray-500 dark:text-gray-400">{formatDate(meeting.date)}</p>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        title="Delete Committee"
        footer={
          <>
            <Button variant="outline" onClick={() => setShowDeleteModal(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete} isLoading={deleting}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-gray-600 dark:text-gray-400">
          Are you sure you want to delete <strong>{toTitleCase(committee.name)}</strong>? This will also delete all
          associated meetings. This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
