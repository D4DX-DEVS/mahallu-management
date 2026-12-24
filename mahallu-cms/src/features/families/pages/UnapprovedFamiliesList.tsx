import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiCheck, FiHome, FiUsers } from 'react-icons/fi';
import Button from '@/components/ui/Button';
import TableCard from '@/components/ui/TableCard';
import StatCard from '@/components/ui/StatCard';
import Table from '@/components/ui/Table';
import EmptyState from '@/components/ui/EmptyState';
import Pagination from '@/components/ui/Pagination';
import TableToolbar from '@/components/ui/TableToolbar';
import { TableColumn, Pagination as PaginationType } from '@/types';
import { Family } from '@/types';
import { ROUTES } from '@/constants/routes';
import { familyService } from '@/services/familyService';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDate, toTitleCase } from '@/utils/format';
import { exportToCSV, exportToJSON, exportToPDF } from '@/utils/exportUtils';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import PageHeader from '@/components/layout/PageHeader';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { logError } from '@/utils/safeLog';

/** Everything not yet approved: new registrations are 'pending', ones an admin set back are 'unapproved'. */
const AWAITING_APPROVAL = 'pending,unapproved';

export default function UnapprovedFamiliesList() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [families, setFamilies] = useState<Family[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const debouncedSearch = useDebounce(searchQuery, 500);

  // A new search invalidates the current page offset
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  useEffect(() => {
    fetchFamilies();
  }, [debouncedSearch, currentPage, itemsPerPage]);

  const fetchFamilies = async () => {
    try {
      setLoading(true);
      setError(null);
      const params: any = { status: AWAITING_APPROVAL, page: currentPage, limit: itemsPerPage };
      if (debouncedSearch) {
        params.search = debouncedSearch;
      }
      const result = await familyService.getAll(params);
      setFamilies(result.data || []);
      setPagination(result.pagination);
    } catch (err: any) {
      setError(loadErrorMessage(err, 'unapproved families'));
      logError('Error fetching families', err);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async (type: 'csv' | 'json' | 'pdf') => {
    try {
      setIsExporting(true);
      const dataToExport = await familyService.getAllForExport({
        status: AWAITING_APPROVAL,
        search: debouncedSearch || undefined,
      });
      if (dataToExport.length === 0) {
        toast.info('No unapproved families to export');
        return;
      }
      const filename = 'unapproved-families';
      const title = 'Unapproved Families';
      switch (type) {
        case 'csv':
          exportToCSV(columns, dataToExport, filename);
          break;
        case 'json':
          exportToJSON(columns, dataToExport, filename);
          break;
        case 'pdf':
          await exportToPDF(columns, dataToExport, filename, title);
          break;
      }
    } catch (error: any) {
      logError('Export error', error);
      toast.error(errorMessage(error, { action: 'export data' }));
    } finally {
      setIsExporting(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      setApproving(true);
      await familyService.update(id, { status: 'approved' });
      await fetchFamilies();
    } catch (err: any) {
      // A failed approval is not a failed page load: setting `error` here
      // replaced the whole table with the retry screen and lost the list.
      toast.error(errorMessage(err, { action: 'approve this family' }));
    } finally {
      setApproving(false);
      setApproveId(null);
    }
  };

  const columns: TableColumn<Family>[] = [
    { key: 'mahallId', label: 'Mahall ID', width: '8.75rem', render: (id) => id || '-' },
    { key: 'houseName', label: 'House Name', width: '9.75rem', sortable: true, render: (name) => toTitleCase(name) },
    {
      key: 'familyHead',
      label: 'Family Head',
      width: '9.75rem',
      render: (head) => (head ? toTitleCase(head) : '-'),
    },
    {
      key: 'members',
      label: 'Members',
      width: '10rem',
      align: 'center',
      render: (members) => members?.length || 0,
    },
    { key: 'area', label: 'Area', width: '6.25rem', render: (area) => (area ? toTitleCase(area) : '-') },
    {
      key: 'createdAt',
      label: 'Created',
      width: '7.75rem',
      render: (date) => formatDate(date),
    },
    {
      key: 'actions',
      label: 'Actions',
      width: '8rem',
      align: 'center',
      render: (_, row) => (
        <Button
          size="sm"
          variant="outline"
          icon={<FiCheck className="h-4 w-4" />}
          onClick={(e) => {
            e.stopPropagation();
            setApproveId(row.id);
          }}
        >
          Approve
        </Button>
      ),
    },
  ];

  const stats = [
    // ponytail: total from server; the members stat still sums the current page
    {
      title: 'Unapproved Families',
      value: pagination?.total ?? families.length,
      icon: <FiHome className="h-5 w-5" />,
    },
    {
      title: 'Total Members',
      value: families.reduce((sum, f) => sum + (f.members?.length || 0), 0),
      icon: <FiUsers className="h-5 w-5" />,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <PageHeader
          title="Unapproved families"
          description="Review and approve pending family registrations."
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-2">
          {stats.map((stat, index) => (
            <StatCard key={index} {...stat} />
          ))}
        </div>
      </div>

      <TableCard>
        <TableToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchEntity="families"
          onRefresh={fetchFamilies}
          onExport={handleExport}
          isExporting={isExporting}
        />

        {error ? (
          <EmptyState
            variant="error"
            entity="unapproved families"
            description={error}
            action={{ label: 'Retry', onClick: fetchFamilies }}
          />
        ) : (
          <>
            <Table
              fixedLayout
              columns={columns}
              data={families}
              isLoading={loading}
              entity="unapproved families"
              emptyVariant={debouncedSearch ? 'no-results' : 'empty'}
              emptyAction={debouncedSearch ? { label: 'Clear filters', onClick: () => setSearchQuery('') } : undefined}
              onRowClick={(row) => navigate(ROUTES.FAMILIES.DETAIL(row.id))}
            />
            {pagination && (
              <div className="mt-4">
                <Pagination
                  currentPage={pagination.page}
                  totalPages={pagination.totalPages}
                  totalItems={pagination.total}
                  itemsPerPage={pagination.limit}
                  entity="families"
                  onPageChange={setCurrentPage}
                  onItemsPerPageChange={(items) => {
                    setItemsPerPage(items);
                    setCurrentPage(1);
                  }}
                />
              </div>
            )}
          </>
        )}
      </TableCard>
      <ConfirmDialog
        isOpen={Boolean(approveId)}
        title="Approve this family?"
        message="This family will move into the approved family register."
        confirmLabel="Approve family"
        variant="primary"
        isLoading={approving}
        onConfirm={() => approveId && handleApprove(approveId)}
        onCancel={() => setApproveId(null)}
      />
    </div>
  );
}
