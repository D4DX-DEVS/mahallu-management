import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiEdit2, FiPlus, FiSlash } from 'react-icons/fi';
import TableCard from '@/components/ui/TableCard';
import TableToolbar from '@/components/ui/TableToolbar';
import Table from '@/components/ui/Table';
import Pagination from '@/components/ui/Pagination';
import EmptyState from '@/components/ui/EmptyState';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import SearchableSelect from '@/components/ui/SearchableSelect';
import ActionsMenu from '@/components/ui/ActionsMenu';
import Alert from '@/components/ui/Alert';
import { TableColumn, Member, Pagination as PaginationType } from '@/types';
import { collectibleService, PersonalPlan } from '@/services/collectibleService';
import { memberService } from '@/services/memberService';
import { tenantService } from '@/services/tenantService';
import { fetchAllPages } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { getTenantId } from '@/utils/tenantHelper';
import { useDebounce } from '@/hooks/useDebounce';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { toTitleCase } from '@/utils/format';
import { currentMonthKey, monthLabel } from '@/utils/varisangyaPeriod';

interface EditorState {
  memberId: string;
  /** Editing an existing plan: the person cannot be changed. */
  existing: boolean;
  mode: 'grade' | 'amount';
  grade: string;
  amount: string;
  from: string;
}

const emptyEditor = (): EditorState => ({ memberId: '', existing: false, mode: 'grade', grade: '', amount: '', from: currentMonthKey() });

/**
 * Persons who pay their OWN varisangya on top of the family's. The admin picks a grade (from Mahall settings)
 * or a custom monthly amount and the first month that is due. Their dues show under Live dues > Personal
 * varisangya; their payments are recorded for the member (not the family) on the payment form.
 */
export default function PersonalVarisangyaPlans() {
  const { user, currentTenantId, isSuperAdmin } = useAuthStore();
  const tenantId = getTenantId(user, currentTenantId);
  const [plans, setPlans] = useState<PersonalPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 400);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [pagination, setPagination] = useState<PaginationType | null>(null);
  const [grades, setGrades] = useState<{ name: string; amount: number }[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [stopping, setStopping] = useState<PersonalPlan | null>(null);
  const [stopBusy, setStopBusy] = useState(false);

  useEffect(() => setCurrentPage(1), [debouncedSearch]);

  const fetchPlans = useCallback(async () => {
    if (!tenantId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const result = await collectibleService.getPersonalPlans({
        search: debouncedSearch || undefined,
        page: currentPage,
        limit: itemsPerPage,
      });
      setPlans(result.data);
      setPagination(result.pagination);
    } catch (err) {
      setError(loadErrorMessage(err, 'personal varisangya'));
    } finally {
      setLoading(false);
    }
  }, [tenantId, debouncedSearch, currentPage, itemsPerPage]);

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  useEffect(() => {
    if (!tenantId) return;
    tenantService
      .getById(tenantId)
      .then((t) => setGrades(t?.settings?.varisangyaGrades || []))
      .catch(() => setGrades([]));
  }, [tenantId]);

  const loadMembers = async () => {
    if (members.length > 0 || membersLoading) return;
    try {
      setMembersLoading(true);
      setMembers(await fetchAllPages<Member>((p) => memberService.getAll(p)));
    } catch (err) {
      toast.error(errorMessage(err, { action: 'load members' }));
    } finally {
      setMembersLoading(false);
    }
  };

  const memberOptions = useMemo(
    () =>
      members.map((m) => ({
        value: m.id,
        label: `${toTitleCase(m.name)}${m.personalVarisangya?.enabled ? ' (already set up)' : ''}`,
        sublabel: [m.mahallId, m.familyName && toTitleCase(m.familyName), m.phone].filter(Boolean).join(' · '),
      })),
    [members]
  );

  const openAdd = () => {
    setEditor(emptyEditor());
    loadMembers();
  };

  const openEdit = (plan: PersonalPlan) =>
    setEditor({
      memberId: plan.memberId,
      existing: true,
      mode: plan.amount ? 'amount' : 'grade',
      grade: plan.grade || '',
      amount: plan.amount ? String(plan.amount) : '',
      from: plan.from || currentMonthKey(),
    });

  const editorPlan = editor?.existing ? plans.find((p) => p.memberId === editor.memberId) : undefined;
  const selectedGradeAmount = grades.find((g) => g.name === editor?.grade)?.amount;

  const save = async () => {
    if (!editor) return;
    if (!editor.memberId) return toast.error('Please choose the person.');
    if (editor.mode === 'grade' && !editor.grade) return toast.error('Please choose a varisangya grade.');
    const amount = Number(editor.amount);
    if (editor.mode === 'amount' && !(amount > 0)) return toast.error('Please enter a monthly amount greater than zero.');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(editor.from)) return toast.error('Please choose the first month.');
    try {
      setSaving(true);
      await collectibleService.savePersonalPlan(editor.memberId, {
        ...(editor.mode === 'grade' ? { grade: editor.grade } : { amount: Math.round(amount * 100) / 100 }),
        from: editor.from,
      });
      toast.success(editor.existing ? 'Personal varisangya updated' : 'Personal varisangya set up');
      setEditor(null);
      setMembers([]); // the "already set up" marks are stale now
      fetchPlans();
    } catch (err) {
      toast.error(errorMessage(err, { action: 'save the personal varisangya' }));
    } finally {
      setSaving(false);
    }
  };

  const stop = async () => {
    if (!stopping) return;
    try {
      setStopBusy(true);
      await collectibleService.removePersonalPlan(stopping.memberId);
      toast.success('Personal varisangya stopped');
      setStopping(null);
      setMembers([]);
      fetchPlans();
    } catch (err) {
      toast.error(errorMessage(err, { action: 'stop the personal varisangya' }));
    } finally {
      setStopBusy(false);
    }
  };

  const columns: TableColumn<PersonalPlan>[] = [
    {
      key: 'name',
      label: 'Person',
      width: '13rem',
      render: (v, row) => (
        <div>
          <div className="font-medium text-foreground">{toTitleCase(v)}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">{[row.mahallId, row.phone].filter(Boolean).join(' · ')}</div>
        </div>
      ),
    },
    { key: 'familyName', label: 'Family', width: '10rem', priority: 'secondary', render: (v) => (v ? toTitleCase(v) : '—') },
    {
      key: 'grade',
      label: 'Varisangya',
      width: '9rem',
      render: (_, row) => (row.amount ? 'Custom amount' : row.grade ? toTitleCase(row.grade) : '—'),
    },
    { key: 'monthlyAmount', label: 'Monthly', width: '7rem', align: 'right', render: (v) => `₹${(v || 0).toLocaleString('en-IN')}` },
    { key: 'from', label: 'From', width: '7rem', priority: 'secondary', render: (v) => monthLabel(v) },
    {
      key: 'active',
      label: 'Status',
      width: '7rem',
      render: (v) =>
        v ? (
          <span className="text-sm font-medium text-success">Active</span>
        ) : (
          <span className="text-sm text-gray-500" title="Not billed: the member is inactive or has passed away">
            Not billed
          </span>
        ),
    },
    {
      key: 'actions',
      label: '',
      width: '3rem',
      align: 'right',
      render: (_, row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <ActionsMenu
            label={`Actions for ${toTitleCase(row.name)}`}
            items={[
              { label: 'Change', icon: <FiEdit2 className="h-4 w-4" />, onClick: () => openEdit(row) },
              { label: 'Stop personal varisangya', icon: <FiSlash className="h-4 w-4" />, variant: 'danger' as const, onClick: () => setStopping(row) },
            ]}
          />
        </div>
      ),
    },
  ];

  if (isSuperAdmin && !tenantId) {
    return (
      <Alert variant="info" title="Select a Mahallu first">
        Please select a Mahallu from the top menu to set up personal varisangya.
      </Alert>
    );
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-gray-600 dark:text-gray-400">
          Members who pay their own varisangya, on top of their family's. Record their payments on the payment form
          under <span className="font-medium">Members</span>; their dues are under Live dues &gt; Personal varisangya.
        </p>
        <Button icon={<FiPlus />} onClick={openAdd}>
          Add person
        </Button>
      </div>

      <TableCard>
        <TableToolbar searchQuery={searchQuery} onSearchChange={setSearchQuery} searchEntity="persons" onRefresh={fetchPlans} />
        {error ? (
          <EmptyState variant="error" entity="personal varisangya" description={error} action={{ label: 'Try again', onClick: fetchPlans }} />
        ) : (
          <>
            <Table
              fixedLayout
              columns={columns}
              data={plans}
              rowKey={(row: PersonalPlan) => row.memberId}
              isLoading={loading}
              entity="persons with personal varisangya"
              emptyVariant={debouncedSearch ? 'no-results' : 'empty'}
              emptyAction={debouncedSearch ? { label: 'Clear search', onClick: () => setSearchQuery('') } : { label: 'Add person', onClick: openAdd }}
              onRowClick={openEdit}
            />
            {pagination && (
              <div className="mt-4">
                <Pagination
                  currentPage={pagination.page}
                  totalPages={pagination.totalPages}
                  totalItems={pagination.total}
                  itemsPerPage={pagination.limit}
                  entity="persons"
                  onPageChange={setCurrentPage}
                  onItemsPerPageChange={(n) => {
                    setItemsPerPage(n);
                    setCurrentPage(1);
                  }}
                />
              </div>
            )}
          </>
        )}
      </TableCard>

      <Modal
        isOpen={!!editor}
        onClose={() => setEditor(null)}
        title={editor?.existing ? 'Change personal varisangya' : 'Set up personal varisangya'}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button onClick={save} isLoading={saving}>
              Save
            </Button>
          </>
        }
      >
        {editor && (
          <div className="space-y-4">
            {editor.existing ? (
              <p className="text-sm text-foreground">
                <span className="font-medium">{toTitleCase(editorPlan?.name)}</span>
                {editorPlan?.familyName ? ` · ${toTitleCase(editorPlan.familyName)}` : ''}
              </p>
            ) : (
              <SearchableSelect
                label="Person"
                required
                placeholder={membersLoading ? 'Loading members…' : 'Search by name, ID or phone'}
                options={memberOptions}
                value={editor.memberId}
                isLoading={membersLoading}
                onChange={(memberId) => setEditor((e) => (e ? { ...e, memberId } : e))}
              />
            )}
            <Select
              label="Monthly varisangya"
              value={editor.mode}
              onChange={(e) => setEditor((s) => (s ? { ...s, mode: e.target.value as EditorState['mode'] } : s))}
              options={[
                { value: 'grade', label: 'A varisangya grade' },
                { value: 'amount', label: 'A custom amount' },
              ]}
            />
            {editor.mode === 'grade' ? (
              grades.length > 0 ? (
                <Select
                  label="Grade"
                  value={editor.grade}
                  onChange={(e) => setEditor((s) => (s ? { ...s, grade: e.target.value } : s))}
                  options={[
                    { value: '', label: 'Select grade...' },
                    ...grades.map((g) => ({ value: g.name, label: `${toTitleCase(g.name)} - ₹${g.amount}/month` })),
                  ]}
                  helperText={selectedGradeAmount !== undefined ? `₹${selectedGradeAmount} a month` : undefined}
                />
              ) : (
                <Alert variant="warning" title="No grades set up">
                  This Mahallu has no varisangya grades yet (Mahall settings). Use a custom amount instead.
                </Alert>
              )
            ) : (
              <Input
                label="Monthly amount"
                type="number"
                min={0}
                step={0.01}
                value={editor.amount}
                onChange={(e) => setEditor((s) => (s ? { ...s, amount: e.target.value } : s))}
                required
              />
            )}
            <Input
              label="Due from"
              type="month"
              value={editor.from}
              onChange={(e) => setEditor((s) => (s ? { ...s, from: e.target.value } : s))}
              helperText="The first month this person owes. Earlier months are never due."
              required
            />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!stopping}
        title={stopping ? `Stop ${toTitleCase(stopping.name)}'s personal varisangya?` : 'Stop personal varisangya?'}
        message="They will no longer be billed. Payments already recorded are kept."
        confirmLabel="Stop"
        variant="danger"
        isLoading={stopBusy}
        onConfirm={stop}
        onCancel={() => setStopping(null)}
      />
    </>
  );
}
