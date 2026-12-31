import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiEye, FiDollarSign, FiHome, FiCreditCard, FiDownload } from 'react-icons/fi';
import TableCard from '@/components/ui/TableCard';
import ActionsMenu from '@/components/ui/ActionsMenu';
import StatCard from '@/components/ui/StatCard';
import Table from '@/components/ui/Table';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Pagination from '@/components/ui/Pagination';
import TableToolbar from '@/components/ui/TableToolbar';
import { TableColumn, Pagination as PaginationType, Family } from '@/types';
import { familyService } from '@/services/familyService';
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

interface FamilyVarisangyaData extends Family {
  totalVarisangya?: number;
  varisangyaCount?: number;
  lastPaymentDate?: string;
}

const FAMILY_BASE = ROUTES.COLLECTIBLES.FAMILY_VARISANGYA.BASE;

const getFamilyId = (v: any) =>
  typeof v.familyId === 'object' && v.familyId != null ? (v.familyId as any).id : v.familyId;

export default function FamilyVarisangyaList() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [families, setFamilies] = useState<FamilyVarisangyaData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportingRowId, setExportingRowId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  /* Payments and amount across every family payment (all pages), from the server. */
  const [summary, setSummary] = useState<CollectionSummary>(EMPTY_COLLECTION_SUMMARY);

  const debouncedSearch = useDebounce(searchQuery, 500);

  // A page number that only made sense for the previous search must not
  // survive into the new one - reset it once the debounce settles.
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

      const params: any = {
        page: currentPage,
        limit: itemsPerPage,
      };
      if (debouncedSearch) {
        params.search = debouncedSearch;
      }

      const familiesResult = await familyService.getAll(params);
      const familiesData = familiesResult.data;
      // /collectibles/varisangya defaults to 10 rows with no limit passed - fetch every
      // page so per-family totals aren't computed off an arbitrary slice.
      const allVarisangyas = await fetchAllPages<Varisangya>((p) => collectibleService.getAllVarisangyas(p));
      // The cards total every family payment, not just the families on this page.
      const { summary: familySummary } = await collectibleService.getAllVarisangyas({
        hasFamily: true,
        page: 1,
        limit: 1,
      });
      setSummary(familySummary);

      const familiesWithVarisangya = familiesData.map((family) => {
        const fid = (family as any).id ?? (family as any)._id;
        const familyVarisangyas = allVarisangyas.filter((v) => getFamilyId(v) === fid);
        const totalVarisangya = familyVarisangyas.reduce((sum, v) => sum + (v.amount || 0), 0);
        const lastPayment = familyVarisangyas.sort(
          (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()
        )[0];
        return {
          ...family,
          totalVarisangya,
          varisangyaCount: familyVarisangyas.length,
          lastPaymentDate: lastPayment?.paymentDate,
        };
      });

      setFamilies(familiesWithVarisangya);
      if (familiesResult.pagination) {
        setPagination(familiesResult.pagination);
      }
    } catch (err: any) {
      setError(loadErrorMessage(err, 'families'));
      console.error('Error fetching families:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async (type: 'csv' | 'json' | 'pdf') => {
    try {
      setIsExporting(true);
      const filters: any = {};
      if (debouncedSearch) filters.search = debouncedSearch;
      // /families and /collectibles/varisangya cap limit at 100 and 400 above it, so a
      // single limit:10000 request always failed - page through both instead.
      const familiesData = await fetchAllPages<Family>((p) => familyService.getAll({ ...filters, ...p }));
      const allVarisangyas = await fetchAllPages<Varisangya>((p) => collectibleService.getAllVarisangyas(p));
      const dataToExport = familiesData.map((family) => {
        const familyVarisangyas = allVarisangyas.filter((v) => getFamilyId(v) === family.id);
        const totalVarisangya = familyVarisangyas.reduce((sum, v) => sum + (v.amount || 0), 0);
        const lastPayment = familyVarisangyas.sort(
          (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()
        )[0];
        return {
          ...family,
          totalVarisangya,
          varisangyaCount: familyVarisangyas.length,
          lastPaymentDate: lastPayment?.paymentDate,
        };
      });
      if (dataToExport.length === 0) {
        toast.info('No family varisangya data to export');
        return;
      }
      switch (type) {
        case 'csv':
          exportToCSV(columns, dataToExport, 'family-varisangya');
          break;
        case 'json':
          exportToJSON(columns, dataToExport, 'family-varisangya');
          break;
        case 'pdf':
          {
            const invoices: InvoiceDetails[] = [];
            for (const family of familiesData) {
              const familyVarisangyas = allVarisangyas.filter((v) => getFamilyId(v) === family.id);
              for (const entry of familyVarisangyas) {
                invoices.push({
                  title: 'Family Varisangya Payment',
                  receiptNo: entry.receiptNo,
                  payerLabel: 'Family',
                  payerName: toTitleCase(family.houseName) || '-',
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
              `family-varisangya-invoices-${new Date().toISOString().split('T')[0]}`
            );
          }
          break;
      }
    } catch (error: any) {
      toast.error(errorMessage(error, { action: 'export family varisangya data' }));
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportRow = async (row: FamilyVarisangyaData, type: 'csv' | 'json' | 'pdf') => {
    try {
      setExportingRowId(row.id);
      const filename = `family-varisangya-${(row.houseName || row.id).replace(/\s+/g, '-')}`;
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
            const familyVarisangyas = await fetchAllPages<Varisangya>((p) =>
              collectibleService.getAllVarisangyas({ familyId: row.id, ...p })
            );
            if (familyVarisangyas.length === 0) {
              toast.info('No payment records to export for this family');
              return;
            }
            const invoices: InvoiceDetails[] = familyVarisangyas.map((entry: any) => ({
              title: 'Family Varisangya Payment',
              receiptNo: entry.receiptNo || '-',
              payerLabel: 'Family',
              payerName: toTitleCase(row.houseName) || '-',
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
      toast.error(errorMessage(error, { action: 'export family varisangya records' }));
    } finally {
      setExportingRowId(null);
    }
  };

  const columns: TableColumn<FamilyVarisangyaData>[] = [
    {
      key: 'houseName',
      label: 'House name',
      sortable: true,
      width: '14rem',
      render: (name, row) => (
        <Link
          to={ROUTES.FAMILIES.DETAIL(row.id)}
          className="text-primary-600 hover:text-primary-700 dark:text-primary-400"
        >
          {toTitleCase(name)}
        </Link>
      ),
    },
    { key: 'mahallId', label: 'Mahall ID', sortable: true, priority: 'secondary', width: '8rem' },
    {
      key: 'varisangyaCount',
      label: 'Payments',
      width: '8rem',
      align: 'center',
      sortable: true,
      render: (count) => count || 0,
    },
    {
      key: 'totalVarisangya',
      label: 'Total amount',
      width: '10rem',
      align: 'right',
      sortable: true,
      render: (amount) => `₹${(amount || 0).toLocaleString('en-IN')}`,
    },
    {
      key: 'lastPaymentDate',
      label: 'Last payment',
      width: '9rem',
      priority: 'secondary',
      sortable: true,
      render: (date) => (date ? formatDate(date) : '—'),
    },
    {
      key: 'actions',
      label: '',
      width: '6.5rem',
      align: 'right',
      sortable: false,
      render: (_, row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionsMenu
            label={`Actions for ${toTitleCase(row.houseName)}`}
            items={[
              {
                label: 'View Transactions',
                icon: <FiEye className="h-4 w-4" />,
                onClick: () => navigate(`${FAMILY_BASE}?view=transactions&familyId=${row.id}`),
              },
              {
                label: 'View Wallet',
                icon: <FiDollarSign className="h-4 w-4" />,
                onClick: () => navigate(`${FAMILY_BASE}?view=wallet&familyId=${row.id}`),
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
      title: 'Total Families',
      value: pagination?.total || families.length,
      icon: <FiHome className="h-5 w-5" />,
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
          searchEntity="families"
          onRefresh={fetchFamilies}
          onExport={handleExport}
          isExporting={isExporting}
        />
        {error ? (
          <EmptyState
            variant="error"
            entity="families"
            description={error}
            action={{ label: 'Try again', onClick: fetchFamilies }}
          />
        ) : (
          <>
            <Table
              fixedLayout
              columns={columns}
              data={families}
              isLoading={loading}
              entity="families"
              emptyVariant={isFiltered ? 'no-results' : 'empty'}
              emptyAction={isFiltered ? { label: 'Clear filters', onClick: () => { setSearchQuery(''); setCurrentPage(1); } } : undefined}
              onRowClick={(row) => navigate(`${FAMILY_BASE}?view=transactions&familyId=${row.id}`)}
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
