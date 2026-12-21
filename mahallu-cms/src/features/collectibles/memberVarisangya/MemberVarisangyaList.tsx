import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiEye, FiDollarSign, FiUsers, FiCreditCard, FiDownload } from 'react-icons/fi';
import TableCard from '@/components/ui/TableCard';
import ActionsMenu from '@/components/ui/ActionsMenu';
import StatCard from '@/components/ui/StatCard';
import Table from '@/components/ui/Table';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Pagination from '@/components/ui/Pagination';
import TableToolbar from '@/components/ui/TableToolbar';
import { TableColumn, Pagination as PaginationType, Member } from '@/types';
import { memberService } from '@/services/memberService';
import {
  collectibleService,
  Varisangya,
  CollectionSummary,
  EMPTY_COLLECTION_SUMMARY,
} from '@/services/collectibleService';
import { fetchAllPages } from '@/services/api';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDate, toTitleCase } from '@/utils/format';
import { ROUTES } from '@/constants/routes';
import { exportToCSV, exportToJSON } from '@/utils/exportUtils';
import { periodFields } from '../varisangyaInvoice';
import { exportInvoicesToPdf, InvoiceDetails } from '@/utils/invoiceUtils';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';

interface MemberVarisangyaData extends Member {
  totalVarisangya?: number;
  varisangyaCount?: number;
  lastPaymentDate?: string;
}

const MEMBER_BASE = ROUTES.COLLECTIBLES.MEMBER_VARISANGYA.BASE;

const getMemberId = (v: any) =>
  typeof v.memberId === 'object' && v.memberId != null ? v.memberId.id : v.memberId;

export default function MemberVarisangyaList() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [members, setMembers] = useState<MemberVarisangyaData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportingRowId, setExportingRowId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  /* Payments and amount across every member payment (all pages), from the server. */
  const [summary, setSummary] = useState<CollectionSummary>(EMPTY_COLLECTION_SUMMARY);

  const debouncedSearch = useDebounce(searchQuery, 500);

  // A page number that only made sense for the previous search must not
  // survive into the new one - reset it once the debounce settles.
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  useEffect(() => {
    fetchMembers();
  }, [debouncedSearch, currentPage, itemsPerPage]);

  const fetchMembers = async () => {
    try {
      setLoading(true);
      setError(null);
      const params: any = { page: currentPage, limit: itemsPerPage };
      if (debouncedSearch) params.search = debouncedSearch;
      const membersResult = await memberService.getAll(params);
      const membersData = membersResult.data;
      // /collectibles/varisangya defaults to 10 rows with no limit passed - fetch every
      // page so per-member totals aren't computed off an arbitrary slice.
      const allVarisangyas = await fetchAllPages<Varisangya>((p) => collectibleService.getAllVarisangyas(p));
      // The cards total every member payment, not just the members on this page.
      const { summary: memberSummary } = await collectibleService.getAllVarisangyas({
        hasMember: true,
        page: 1,
        limit: 1,
      });
      setSummary(memberSummary);
      const membersWithVarisangya = membersData.map((member) => {
        const memberVarisangyas = allVarisangyas.filter((v) => getMemberId(v) === member.id);
        const totalVarisangya = memberVarisangyas.reduce((sum, v) => sum + (v.amount || 0), 0);
        const lastPayment = memberVarisangyas.sort(
          (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()
        )[0];
        return {
          ...member,
          totalVarisangya,
          varisangyaCount: memberVarisangyas.length,
          lastPaymentDate: lastPayment?.paymentDate,
        };
      });
      setMembers(membersWithVarisangya);
      if (membersResult.pagination) setPagination(membersResult.pagination);
    } catch (err: any) {
      setError(loadErrorMessage(err, 'members'));
      console.error('Error fetching members:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async (type: 'csv' | 'json' | 'pdf') => {
    try {
      setIsExporting(true);
      const filters: any = {};
      if (debouncedSearch) filters.search = debouncedSearch;
      // /members and /collectibles/varisangya cap limit at 100 and 400 above it, so a
      // single limit:10000 request always failed - page through both instead.
      const membersData = await fetchAllPages<Member>((p) => memberService.getAll({ ...filters, ...p }));
      const allVarisangyas = await fetchAllPages<Varisangya>((p) => collectibleService.getAllVarisangyas(p));
      const dataToExport = membersData.map((member) => {
        const memberVarisangyas = allVarisangyas.filter((v) => getMemberId(v) === member.id);
        const totalVarisangya = memberVarisangyas.reduce((sum, v) => sum + (v.amount || 0), 0);
        const lastPayment = memberVarisangyas.sort(
          (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()
        )[0];
        return {
          ...member,
          totalVarisangya,
          varisangyaCount: memberVarisangyas.length,
          lastPaymentDate: lastPayment?.paymentDate,
        };
      });
      if (dataToExport.length === 0) {
        toast.info('No member varisangya data to export');
        return;
      }
      switch (type) {
        case 'csv':
          exportToCSV(columns, dataToExport, 'member-varisangya');
          break;
        case 'json':
          exportToJSON(columns, dataToExport, 'member-varisangya');
          break;
        case 'pdf':
          {
            const invoices: InvoiceDetails[] = [];
            for (const member of membersData) {
              const memberVarisangyas = allVarisangyas.filter((v) => getMemberId(v) === member.id);
              for (const entry of memberVarisangyas) {
                invoices.push({
                  title: 'Member Varisangya Payment',
                  receiptNo: entry.receiptNo,
                  payerLabel: 'Member',
                  payerName: toTitleCase(member.name) || '-',
                  amount: entry.amount,
                  paymentDate: entry.paymentDate,
                  paymentMethod: entry.paymentMethod,
                  remarks: entry.remarks,
                  ...periodFields(entry),
                });
              }
            }
            await exportInvoicesToPdf(
              invoices,
              `member-varisangya-invoices-${new Date().toISOString().split('T')[0]}`
            );
          }
          break;
      }
    } catch (error: any) {
      toast.error(errorMessage(error, { action: 'export member varisangya data' }));
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportRow = async (row: MemberVarisangyaData, type: 'csv' | 'json' | 'pdf') => {
    try {
      setExportingRowId(row.id);
      const filename = `member-varisangya-${(row.name || row.id).replace(/\s+/g, '-')}`;
      const singleRow = [row];
      switch (type) {
        case 'csv':
          exportToCSV(columns, singleRow, filename);
          break;
        case 'json':
          exportToJSON(columns, singleRow, filename);
          break;
        case 'pdf':
          {
            const memberVarisangyas = await fetchAllPages<Varisangya>((p) =>
              collectibleService.getAllVarisangyas({ memberId: row.id, ...p })
            );
            if (memberVarisangyas.length === 0) {
              toast.info('No payment records to export for this member');
              return;
            }
            const invoices: InvoiceDetails[] = memberVarisangyas.map((entry: any) => ({
              title: 'Member Varisangya Payment',
              receiptNo: entry.receiptNo || '-',
              payerLabel: 'Member',
              payerName: toTitleCase(row.name) || '-',
              amount: entry.amount,
              paymentDate: entry.paymentDate,
              paymentMethod: entry.paymentMethod || '-',
              remarks: entry.remarks || '',
              ...periodFields(entry),
            }));
            await exportInvoicesToPdf(invoices, filename);
          }
          break;
      }
    } catch (error: any) {
      toast.error(errorMessage(error, { action: 'export member varisangya records' }));
    } finally {
      setExportingRowId(null);
    }
  };

  const columns: TableColumn<MemberVarisangyaData>[] = [
    {
      key: 'name',
      label: 'Member name',
      sortable: true,
      width: '14rem',
      render: (name, row) => (
        <Link
          to={ROUTES.MEMBERS.DETAIL(row.id)}
          className="text-primary-600 hover:text-primary-700 dark:text-primary-400"
        >
          {toTitleCase(name)}
        </Link>
      ),
    },
    { key: 'familyName', label: 'Family', sortable: true, priority: 'secondary', width: '12rem', render: (name) => toTitleCase(name) },
    { key: 'varisangyaCount', label: 'Payments', align: 'center', sortable: true, width: '8rem', render: (count) => count || 0 },
    {
      key: 'totalVarisangya',
      label: 'Total amount',
      width: '10rem',
      align: 'right',
      sortable: true,
      render: (amount) => `₹${(amount || 0).toLocaleString('en-IN')}`,
    },
    { key: 'lastPaymentDate', label: 'Last payment', sortable: true, priority: 'secondary', width: '9rem', render: (date) => (date ? formatDate(date) : '—') },
    {
      key: 'actions',
      label: '',
      width: '6.5rem',
      align: 'right',
      sortable: false,
      render: (_, row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionsMenu
            label={`Actions for ${toTitleCase(row.name)}`}
            items={[
              {
                label: 'View Transactions',
                icon: <FiEye className="h-4 w-4" />,
                onClick: () => navigate(`${MEMBER_BASE}?view=transactions&memberId=${row.id}`),
              },
              {
                label: 'View Wallet',
                icon: <FiDollarSign className="h-4 w-4" />,
                onClick: () => navigate(`${MEMBER_BASE}?view=wallet&memberId=${row.id}`),
              },
              {
                label: 'Export as CSV',
                icon: exportingRowId === row.id ? <LoadingSpinner size="sm" /> : <FiDownload className="h-4 w-4" />,
                disabled: exportingRowId === row.id,
                disabledReason: 'Exporting…',
                onClick: () => handleExportRow(row, 'csv'),
              },
              {
                label: 'Export as JSON',
                icon: exportingRowId === row.id ? <LoadingSpinner size="sm" /> : <FiDownload className="h-4 w-4" />,
                disabled: exportingRowId === row.id,
                disabledReason: 'Exporting…',
                onClick: () => handleExportRow(row, 'json'),
              },
              {
                label: 'Export as PDF',
                icon: exportingRowId === row.id ? <LoadingSpinner size="sm" /> : <FiDownload className="h-4 w-4" />,
                disabled: exportingRowId === row.id,
                disabledReason: 'Exporting…',
                onClick: () => handleExportRow(row, 'pdf'),
              },
            ]}
          />
        </div>
      ),
    },
  ];

  const stats = [
    {
      title: 'Total Members',
      value: pagination?.total || members.length,
      icon: <FiUsers className="h-5 w-5" />,
    },
    { title: 'Total Payments', value: summary.count, icon: <FiCreditCard className="h-5 w-5" /> },
    {
      title: 'Total Amount',
      value: `₹${summary.totalAmount.toLocaleString()}`,
      icon: <FiDollarSign className="h-5 w-5" />,
    },
  ];

  const isFiltered = Boolean(debouncedSearch);

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {stats.map((stat, index) => (
          <StatCard key={index} {...stat} />
        ))}
      </div>
      <TableCard>
        <TableToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchEntity="members"
          onRefresh={fetchMembers}
          onExport={handleExport}
          isExporting={isExporting}
        />
        {error ? (
          <EmptyState
            variant="error"
            entity="members"
            description={error}
            action={{ label: 'Try again', onClick: fetchMembers }}
          />
        ) : (
          <>
            <Table
              fixedLayout
              columns={columns}
              data={members}
              isLoading={loading}
              entity="members"
              emptyVariant={isFiltered ? 'no-results' : 'empty'}
              emptyAction={isFiltered ? { label: 'Clear filters', onClick: () => { setSearchQuery(''); setCurrentPage(1); } } : undefined}
              onRowClick={(row) => navigate(`${MEMBER_BASE}?view=transactions&memberId=${row.id}`)}
            />

            {pagination && (
              <div className="mt-4">
                <Pagination
                  currentPage={pagination.page}
                  totalPages={pagination.totalPages}
                  totalItems={pagination.total}
                  itemsPerPage={pagination.limit}
                  entity="members"
                  onPageChange={setCurrentPage}
                  onItemsPerPageChange={(size) => {
                    setItemsPerPage(size);
                    setCurrentPage(1);
                  }}
                />
              </div>
            )}
          </>
        )}
      </TableCard>
    </>
  );
}
