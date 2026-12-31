import { useState, useEffect, useCallback } from 'react';
import { FiAlertCircle, FiCheckCircle, FiDollarSign, FiFastForward, FiHome, FiUser } from 'react-icons/fi';
import TableCard from '@/components/ui/TableCard';
import StatCard from '@/components/ui/StatCard';
import Table from '@/components/ui/Table';
import Pagination from '@/components/ui/Pagination';
import FilterPanel from '@/components/ui/FilterPanel';
import Checkbox from '@/components/ui/Checkbox';
import EmptyState from '@/components/ui/EmptyState';
import Button from '@/components/ui/Button';
import Select from '@/components/ui/Select';
import Tabs from '@/components/ui/Tabs';
import TableToolbar from '@/components/ui/TableToolbar';
import { TableColumn, Pagination as PaginationType } from '@/types';
import { collectibleService, DuesSummary, FamilyDue, MemberDue } from '@/services/collectibleService';
import { fetchAllPages } from '@/services/api';
import { useDebounce } from '@/hooks/useDebounce';
import { exportToCSV } from '@/utils/exportUtils';
import { loadErrorMessage, errorMessage } from '@/utils/errors';
import { toast } from '@/store/toastStore';
import PageHeader from '@/components/layout/PageHeader';
import { toTitleCase } from '@/utils/format';
import { monthLabel } from '@/utils/varisangyaPeriod';

type DuesKind = 'family' | 'member';
type DueRow = FamilyDue | MemberDue;

const money = (v?: number) => `₹${(v || 0).toLocaleString('en-IN')}`;
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 7 }, (_, i) => THIS_YEAR + 1 - i); // next year .. six years back

/**
 * Varisangya expected vs paid for a calendar year, per family or per person with their own varisangya.
 * Payments count toward the months they cover, so an advance shows up as "Advance" and as a later
 * "Paid through" month, and arrears paid late settle the year they were for.
 */
export default function LiveDues() {
  const [kind, setKind] = useState<DuesKind>('family');
  const [year, setYear] = useState(THIS_YEAR);
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const [dues, setDues] = useState<DueRow[]>([]);
  const [summary, setSummary] = useState<DuesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [isExporting, setIsExporting] = useState(false);
  const [isFilterVisible, setIsFilterVisible] = useState(false);

  const debouncedSearch = useDebounce(searchQuery, 500);
  const entity = kind === 'family' ? 'families' : 'persons';

  // A new search/filter invalidates the current page offset
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, onlyPending, kind, year]);

  const load = useCallback(
    (params: { page?: number; limit?: number }) => {
      const query = { search: debouncedSearch || undefined, onlyPending, year, ...params };
      return kind === 'family' ? collectibleService.getFamilyDues(query) : collectibleService.getMemberDues(query);
    },
    [debouncedSearch, onlyPending, year, kind]
  );

  const fetchDues = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await load({ page: currentPage, limit: itemsPerPage });
      setDues(result.dues);
      setSummary(result.summary);
      setPagination(result.pagination);
    } catch (err: any) {
      setError(loadErrorMessage(err, 'dues'));
    } finally {
      setLoading(false);
    }
  }, [load, currentPage, itemsPerPage]);

  useEffect(() => {
    fetchDues();
  }, [fetchDues]);

  const isCurrentYear = year === THIS_YEAR;
  const expectedLabel = isCurrentYear ? 'Expected (YTD)' : year > THIS_YEAR ? 'Expected' : `Expected ${year}`;

  const payerColumns: TableColumn<DueRow>[] =
    kind === 'family'
      ? [
          { key: 'houseName', label: 'House name', sortable: true, width: '12rem', render: (v) => <span className="font-medium text-foreground">{toTitleCase(v)}</span> },
          { key: 'familyHead', label: 'Family head', sortable: true, priority: 'secondary', width: '10rem', render: (v) => (v ? toTitleCase(v) : '—') },
        ]
      : [
          {
            key: 'name',
            label: 'Person',
            sortable: true,
            width: '12rem',
            render: (v, row) => (
              <div>
                <div className="font-medium text-foreground">{toTitleCase(v)}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{(row as MemberDue).mahallId || ''}</div>
              </div>
            ),
          },
          { key: 'familyName', label: 'Family', sortable: true, priority: 'secondary', width: '10rem', render: (v) => (v ? toTitleCase(v) : '—') },
        ];

  const columns: TableColumn<DueRow>[] = [
    // Row number must account for the page offset, not just the index in the slice
    { key: 'no', label: 'No.', width: '4rem', sortable: false, priority: 'secondary', render: (_, __, index) => (currentPage - 1) * itemsPerPage + index + 1 },
    ...payerColumns,
    { key: 'varisangyaGrade', label: 'Grade', sortable: true, priority: 'tertiary', width: '7rem', render: (v) => (v ? toTitleCase(v) : '—') },
    { key: 'monthlyAmount', label: 'Monthly', align: 'right', sortable: true, priority: 'tertiary', width: '7rem', render: (v) => money(v) },
    { key: 'expectedAmount', label: expectedLabel, align: 'right', sortable: true, priority: 'secondary', width: '8.5rem', render: (v) => money(v) },
    { key: 'paidAmount', label: 'Paid', align: 'right', sortable: true, width: '7rem', render: (v) => money(v) },
    {
      key: 'paidThrough',
      label: 'Paid through',
      sortable: true,
      priority: 'secondary',
      width: '7.5rem',
      render: (v) => (v ? monthLabel(v) : <span className="text-gray-400">—</span>),
    },
    {
      key: 'dueAmount',
      label: 'Due',
      width: '8rem',
      align: 'right',
      sortable: true,
      render: (v, row) =>
        v > 0 ? (
          <span className="font-semibold text-destructive">{money(v)}</span>
        ) : (row.advanceAmount || 0) > 0 ? (
          <span className="font-medium text-success">Advance {money(row.advanceAmount)}</span>
        ) : (
          <span className="font-medium text-success">Paid up</span>
        ),
    },
  ];

  const exportColumns: TableColumn<DueRow>[] = [
    ...(kind === 'family'
      ? [
          { key: 'houseName', label: 'House Name' },
          { key: 'familyHead', label: 'Family Head' },
        ]
      : [
          { key: 'name', label: 'Person' },
          { key: 'mahallId', label: 'Member ID' },
          { key: 'familyName', label: 'Family' },
          { key: 'from', label: 'Own varisangya from' },
        ]),
    { key: 'varisangyaGrade', label: 'Grade' },
    { key: 'monthlyAmount', label: 'Monthly' },
    { key: 'monthsDue', label: 'Months billed' },
    { key: 'expectedAmount', label: expectedLabel },
    { key: 'paidAmount', label: 'Paid' },
    { key: 'dueAmount', label: 'Due' },
    { key: 'advanceAmount', label: 'Advance' },
    { key: 'paidThrough', label: 'Paid through' },
  ] as TableColumn<DueRow>[];

  // Export covers every matching row, not just the page on screen
  const handleExport = async (_type?: 'csv' | 'json' | 'pdf') => {
    try {
      setIsExporting(true);
      const rows = await fetchAllPages<DueRow>(async (p) => {
        const page = await load(p);
        return { data: page.dues as DueRow[], pagination: page.pagination };
      });
      if (rows.length === 0) {
        toast.info('Nothing to export');
        return;
      }
      exportToCSV(exportColumns, rows, `varisangya-dues-${kind}-${year}`);
    } catch (err: any) {
      toast.error(errorMessage(err, { action: 'export this list' }));
    } finally {
      setIsExporting(false);
    }
  };

  const isFiltered = Boolean(debouncedSearch) || onlyPending;

  return (
    <>
      <PageHeader
        title="Live dues"
        description="Varisangya expected vs paid for a year. Advance payments and late (arrears) payments count toward the months they are for."
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Tabs
          variant="segmented"
          ariaLabel="Whose dues"
          value={kind}
          onChange={(v) => setKind(v as DuesKind)}
          items={[
            { value: 'family', label: 'Families', icon: <FiHome className="h-4 w-4" /> },
            { value: 'member', label: 'Personal varisangya', icon: <FiUser className="h-4 w-4" /> },
          ]}
        />
        <div className="w-36">
          <Select
            label="Year"
            value={String(year)}
            onChange={(e) => setYear(Number(e.target.value))}
            options={YEARS.map((y) => ({ value: String(y), label: y === THIS_YEAR ? `${y} (this year)` : String(y) }))}
          />
        </div>
      </div>

      {summary && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatCard
            title={kind === 'family' ? 'Families' : 'Persons'}
            value={summary.totalFamilies}
            icon={kind === 'family' ? <FiHome className="h-5 w-5" /> : <FiUser className="h-5 w-5" />}
          />
          <StatCard title="With dues" value={summary.familiesWithDues} icon={<FiAlertCircle className="h-5 w-5" />} />
          <StatCard title={`Collected for ${year}`} value={money(summary.totalPaid)} icon={<FiCheckCircle className="h-5 w-5" />} />
          <StatCard title="Total due" value={money(summary.totalDue)} icon={<FiDollarSign className="h-5 w-5" />} />
          <StatCard
            title="Paid in advance"
            value={money(summary.totalAdvance)}
            hint={summary.withAdvance ? `${summary.withAdvance} ${entity}` : undefined}
            icon={<FiFastForward className="h-5 w-5" />}
          />
        </div>
      )}

      <TableCard>
        <TableToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchEntity={entity}
          onFilterClick={() => setIsFilterVisible((open) => !open)}
          isFilterVisible={isFilterVisible}
          hasFilters
          activeFilterCount={onlyPending ? 1 : 0}
          onRefresh={fetchDues}
          onExport={handleExport}
          isExporting={isExporting}
        />

        {isFilterVisible && (
          <FilterPanel onClose={() => setIsFilterVisible(false)}>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
              Show only {entity} with pending dues
            </label>
            {onlyPending && (
              <Button variant="ghost" onClick={() => setOnlyPending(false)}>
                Clear filters
              </Button>
            )}
          </FilterPanel>
        )}

        {error ? (
          <EmptyState variant="error" entity="dues" description={error} action={{ label: 'Try again', onClick: fetchDues }} />
        ) : (
          <>
            <Table
              fixedLayout
              columns={columns}
              data={dues}
              rowKey={(row: DueRow) => ('memberId' in row ? row.memberId : row.familyId)}
              isLoading={loading}
              entity={entity}
              emptyVariant={isFiltered ? 'no-results' : 'empty'}
              emptyAction={
                isFiltered
                  ? { label: 'Clear filters', onClick: () => { setSearchQuery(''); setOnlyPending(false); } }
                  : undefined
              }
            />

            {pagination && (
              <div className="mt-4">
                <Pagination
                  currentPage={pagination.page}
                  totalPages={pagination.totalPages}
                  totalItems={pagination.total}
                  itemsPerPage={pagination.limit}
                  entity={entity}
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
    </>
  );
}
