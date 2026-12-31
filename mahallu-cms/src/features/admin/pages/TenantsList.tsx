import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiAlertCircle, FiCheckCircle, FiEye, FiGlobe, FiPlus, FiShieldOff, FiTrash2, FiXCircle } from 'react-icons/fi';
import TableCard from '@/components/ui/TableCard';
import ActionsMenu from '@/components/ui/ActionsMenu';
import FilterPanel from '@/components/ui/FilterPanel';
import Button from '@/components/ui/Button';
import Select from '@/components/ui/Select';
import StatCard from '@/components/ui/StatCard';
import Table from '@/components/ui/Table';
import Modal from '@/components/ui/Modal';
import TableToolbar from '@/components/ui/TableToolbar';
import Pagination from '@/components/ui/Pagination';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Badge from '@/components/ui/Badge';
import { TableColumn, Pagination as PaginationType } from '@/types';
import { Tenant } from '@/types/tenant';
import { tenantService } from '@/services/tenantService';
import { fetchAllPages } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '@/utils/format';
import { useDebounce } from '@/hooks/useDebounce';
import { exportToCSV, exportToJSON, exportToPDF } from '@/utils/exportUtils';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import PageHeader from '@/components/layout/PageHeader';
import { useServerCounts } from '@/hooks/useServerCounts';
import { toTitleCase } from '@/utils/format';
import StatusBadge from '@/components/ui/StatusBadge';
import { logError } from '@/utils/safeLog';
import { tenantTypeLabel } from '@/constants/tenantTypes';

export default function TenantsList() {
  const { isSuperAdmin } = useAuthStore();
  const navigate = useNavigate();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isFilterVisible, setIsFilterVisible] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [twoFactorFilter, setTwoFactorFilter] = useState('all');
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showTwoFactorModal, setShowTwoFactorModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);

  const debouncedSearch = useDebounce(searchQuery, 500);

  // A new search/filter invalidates the current page offset
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, statusFilter, twoFactorFilter]);

  useEffect(() => {
    if (isSuperAdmin) {
      loadTenants();
    }
  }, [isSuperAdmin, statusFilter, twoFactorFilter, debouncedSearch, currentPage, itemsPerPage]);

  const loadTenants = async () => {
    try {
      setIsLoading(true);
      const params: any = { page: currentPage, limit: itemsPerPage };
      if (statusFilter !== 'all') params.status = statusFilter;
      if (twoFactorFilter !== 'all') params.twoFactor = twoFactorFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      const response = await tenantService.getAll(params);
      setTenants(response.data || []);
      setPagination(response.pagination);
    } catch (error) {
      logError('Error loading tenants', error);
      setTenants([]);
      setPagination(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleExport = async (type: 'csv' | 'json' | 'pdf') => {
    try {
      setIsExporting(true);
      const params: any = {};
      if (statusFilter !== 'all') params.status = statusFilter;
      if (twoFactorFilter !== 'all') params.twoFactor = twoFactorFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      const dataToExport = await fetchAllPages((pageParams) =>
        tenantService.getAll({ ...params, ...pageParams })
      );
      if (dataToExport.length === 0) {
        toast.info('No data to export');
        return;
      }
      const filename = 'tenants';
      const title = 'All Mahalls';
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

  // Search is applied server-side via the `search` param — filtering again here
  // would drop rows the server already matched on other fields.

  const handleSuspend = async () => {
    if (selectedTenant) {
      const name = toTitleCase(selectedTenant.name);
      try {
        await tenantService.suspend(selectedTenant.id);
        await loadTenants();
        setShowSuspendModal(false);
        setSelectedTenant(null);
        toast.success(`${name} suspended`);
      } catch (error: any) {
        toast.error(errorMessage(error, { action: `suspend ${name}` }));
      }
    }
  };

  const handleActivate = async (tenant: Tenant) => {
    try {
      await tenantService.activate(tenant.id);
      await loadTenants();
      toast.success(`${toTitleCase(tenant.name)} activated`);
    } catch (error: any) {
      toast.error(errorMessage(error, { action: `activate ${toTitleCase(tenant.name)}` }));
    }
  };

  const handleDisableTwoFactor = async () => {
    if (selectedTenant) {
      const name = toTitleCase(selectedTenant.name);
      try {
        await tenantService.disableTwoFactor(selectedTenant.id);
        await loadTenants();
        setShowTwoFactorModal(false);
        setSelectedTenant(null);
        toast.success(`Two-factor turned off for ${name}`);
      } catch (error: any) {
        toast.error(errorMessage(error, { action: `turn off two-factor for ${name}` }));
      }
    }
  };

  const handleDelete = async () => {
    if (selectedTenant) {
      const name = toTitleCase(selectedTenant.name);
      try {
        await tenantService.delete(selectedTenant.id);
        await loadTenants();
        setShowDeleteModal(false);
        setSelectedTenant(null);
        toast.success(`${name} deleted`);
      } catch (error: any) {
        toast.error(errorMessage(error, { action: `delete ${name}` }));
      }
    }
  };

  const columns: TableColumn<Tenant>[] = [
    {
      key: 'name',
      label: 'Mahall Name',
      width: '16rem',
      sortable: true,
      render: (value) => <span className="font-medium text-foreground">{toTitleCase(value)}</span>,
    },
    { key: 'code', priority: 'secondary', label: 'Code', width: '8rem' },
    {
      key: 'type',
      label: 'Type',
      width: '9rem',
      render: (type) => <Badge variant="info">{tenantTypeLabel(type)}</Badge>,
    },
    { key: 'location', priority: 'secondary', label: 'Location', width: '12rem', render: (location) => toTitleCase(location) },
    {
      key: 'userCount',
      label: 'Users',
      width: '7rem',
      align: 'center',
      render: (count) => <span className="tabular-nums">{count ?? 0}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: '8rem',
      render: (status) => <StatusBadge status={status} />,
    },
    {
      key: 'twoFactorCount',
      label: '2FA',
      width: '7rem',
      render: (count) =>
        count > 0 ? <Badge variant="warning">On ({count})</Badge> : <span className="text-muted-foreground">Off</span>,
    },
    {
      key: 'since', priority: 'tertiary',
      label: 'Since',
      width: '9rem',
      render: (since) => formatDate(since),
    },
    {
      key: 'actions',
      label: '',
      width: '6.5rem',
      align: 'right',
      sortable: false,
      render: (_, row) => (
        <ActionsMenu
          label={`Actions for ${row.name}`}
          items={[
            {
              label: 'View Details',
              icon: <FiEye className="h-4 w-4" />,
              onClick: () => navigate(`/admin/tenants/${row.id}`),
            },
            row.status === 'active'
              ? {
                  label: 'Suspend',
                  icon: <FiXCircle className="h-4 w-4" />,
                  variant: 'warning',
                  onClick: () => {
                    setSelectedTenant(row);
                    setShowSuspendModal(true);
                  },
                }
              : {
                  label: 'Activate',
                  icon: <FiCheckCircle className="h-4 w-4" />,
                  onClick: () => handleActivate(row),
                },
            ...((row.twoFactorCount ?? 0) > 0
              ? [
                  {
                    label: 'Turn off 2FA',
                    icon: <FiShieldOff className="h-4 w-4" />,
                    variant: 'warning' as const,
                    onClick: () => {
                      setSelectedTenant(row);
                      setShowTwoFactorModal(true);
                    },
                  },
                ]
              : []),
            {
              label: 'Delete',
              icon: <FiTrash2 className="h-4 w-4" />,
              variant: 'danger',
              onClick: () => {
                setSelectedTenant(row);
                setShowDeleteModal(true);
              },
            },
          ]}
        />
      ),
    },
  ];

  // Whole-list counts from the server: these cards used to count only the rows on this page.
  const countBase = {
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(twoFactorFilter === 'enabled' ? { twoFactor: 'enabled' as const } : {}),
  };
  const statusCounts = useServerCounts(
    {
      active: () =>
        isSuperAdmin ? tenantService.getAll({ ...countBase, status: 'active', page: 1, limit: 1 }) : Promise.resolve({ pagination: null }),
      suspended: () =>
        isSuperAdmin ? tenantService.getAll({ ...countBase, status: 'suspended', page: 1, limit: 1 }) : Promise.resolve({ pagination: null }),
    },
    [tenants, isSuperAdmin]
  );

  const stats = [
    {
      title: 'Total Mahalls',
      value: pagination?.total ?? tenants.length,
      icon: <FiGlobe className="h-5 w-5" />,
    },
    {
      title: 'Active Mahalls',
      value: statusCounts.active ?? tenants.filter((t) => t.status === 'active').length,
      icon: <FiCheckCircle className="h-5 w-5" />,
    },
    {
      title: 'Suspended',
      value: statusCounts.suspended ?? tenants.filter((t) => t.status === 'suspended').length,
      icon: <FiAlertCircle className="h-5 w-5" />,
    },
  ];

  if (!isSuperAdmin) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-gray-500 dark:text-gray-400">Super admin access required</p>
      </div>
    );
  }

  const activeFilterCount = (statusFilter !== 'all' ? 1 : 0) + (twoFactorFilter !== 'all' ? 1 : 0);
  const isFiltered = Boolean(debouncedSearch) || activeFilterCount > 0;
  const clearFilters = () => {
    setStatusFilter('all');
    setTwoFactorFilter('all');
  };

  return (
    <>
      <PageHeader
        title="Mahalls"
        description="Manage all mahalls in the system."
        actions={
          <Link to="/admin/tenants/create">
            <Button icon={<FiPlus />} collapseLabel>New mahall</Button>
          </Link>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {stats.map((stat, index) => (
          <StatCard key={index} {...stat} />
        ))}
      </div>

      <TableCard>
        <TableToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchEntity="mahalls"
          onFilterClick={() => setIsFilterVisible((open) => !open)}
          isFilterVisible={isFilterVisible}
          hasFilters
          activeFilterCount={activeFilterCount}
          onRefresh={loadTenants}
          onExport={handleExport}
          isExporting={isExporting}
        />

        {isFilterVisible && (
          <FilterPanel onClose={() => setIsFilterVisible(false)}>
            <div className="w-full sm:w-52">
              <Select
                label="Status"
                options={[
                  { value: 'all', label: 'All statuses' },
                  { value: 'active', label: 'Active' },
                  { value: 'suspended', label: 'Suspended' },
                  { value: 'inactive', label: 'Inactive' },
                ]}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              />
            </div>
            <div className="w-full sm:w-52">
              <Select
                label="Two-factor (2FA)"
                options={[
                  { value: 'all', label: 'All mahalls' },
                  { value: 'enabled', label: '2FA enabled' },
                ]}
                value={twoFactorFilter}
                onChange={(e) => setTwoFactorFilter(e.target.value)}
              />
            </div>
            {activeFilterCount > 0 && (
              <Button variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </FilterPanel>
        )}

        <Table
          fixedLayout
          columns={columns}
          data={tenants}
          isLoading={isLoading}
          entity="mahalls"
          emptyVariant={isFiltered ? 'no-results' : 'empty'}
          emptyAction={
            isFiltered
              ? { label: 'Clear filters', onClick: () => { setSearchQuery(''); clearFilters(); } }
              : { label: 'Add mahall', onClick: () => navigate('/admin/tenants/create') }
          }
          onRowClick={(row) => navigate(`/admin/tenants/${row.id}`)}
        />

        {pagination && (
          <div className="mt-4">
            <Pagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              itemsPerPage={pagination.limit}
              entity="mahalls"
              onPageChange={setCurrentPage}
              onItemsPerPageChange={(size) => {
                setItemsPerPage(size);
                setCurrentPage(1);
              }}
            />
          </div>
        )}
      </TableCard>

      {/* Suspend Modal */}
      <Modal
        isOpen={showSuspendModal}
        onClose={() => {
          setShowSuspendModal(false);
          setSelectedTenant(null);
        }}
        title="Suspend Mahall"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setShowSuspendModal(false);
                setSelectedTenant(null);
              }}
            >
              Cancel
            </Button>
            <Button variant="danger" onClick={handleSuspend}>
              Suspend Mahall
            </Button>
          </>
        }
      >
        <p className="text-gray-600 dark:text-gray-400">
          Are you sure you want to suspend <strong>{toTitleCase(selectedTenant?.name)}</strong>? This will prevent all
          users from accessing this mahall.
        </p>
      </Modal>

      <ConfirmDialog
        isOpen={showTwoFactorModal}
        title={`Turn off 2FA for ${toTitleCase(selectedTenant?.name) || 'this mahall'}?`}
        message={`${selectedTenant?.twoFactorCount ?? 0} account(s) will sign in with username and password only, without the WhatsApp code.`}
        consequence="Each user can switch it back on from their own Security settings."
        confirmLabel="Turn off 2FA"
        variant="primary"
        onConfirm={handleDisableTwoFactor}
        onCancel={() => {
          setShowTwoFactorModal(false);
          setSelectedTenant(null);
        }}
      />

      <ConfirmDialog
        isOpen={showDeleteModal}
        title={`Delete ${toTitleCase(selectedTenant?.name) || 'this mahall'}?`}
        message="This permanently removes the mahall and cannot be undone."
        consequence="All of its data will be deleted too."
        confirmLabel="Delete mahall"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => {
          setShowDeleteModal(false);
          setSelectedTenant(null);
        }}
      />
    </>
  );
}
