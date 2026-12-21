import { useState, useEffect, useMemo, useRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { FiSave, FiX } from 'react-icons/fi';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Alert from '@/components/ui/Alert';
import MultiSelect from '@/components/ui/MultiSelect';
import { collectibleService } from '@/services/collectibleService';
import { familyService } from '@/services/familyService';
import { memberService } from '@/services/memberService';
import { fetchAllPages } from '@/services/api';
import { tenantService } from '@/services/tenantService';
import { Family, Member } from '@/types';
import { Tenant } from '@/types/tenant';
import { downloadInvoicePdf, InvoiceDetails } from '@/utils/invoiceUtils';
import { varisangyaInvoice } from '../varisangyaInvoice';
import {
  COVERAGE_CLASSES,
  COVERAGE_LABELS,
  addMonths,
  coverageOf,
  monthKeyOfDate,
  monthsInPeriod,
  periodError,
  periodLabel,
} from '@/utils/varisangyaPeriod';
import { toast } from '@/store/toastStore';
import { useAuthStore } from '@/store/authStore';
import { getTenantId as extractTenantId } from '@/utils/tenantHelper';
import { errorMessage } from '@/utils/errors';
import { requestIdFor, RequestIdStore } from '@/utils/clientRequestId';
import { logError } from '@/utils/safeLog';
import PageHeader from '@/components/layout/PageHeader';
import { toTitleCase } from '@/utils/format';

const varisangyaSchema = z.object({
  familyIds: z.array(z.string()).max(500, 'Please choose 500 families or fewer at a time.').optional(),
  memberIds: z.array(z.string()).max(500, 'Please choose 500 members or fewer at a time.').optional(),
  amount: z.number().min(0.01, 'Amount is required'),
  paymentDate: z.string().max(200, 'Please keep the payment date to 200 characters or less.').min(1, 'Payment date is required'),
  paymentMethod: z.string().max(200, 'Please keep the payment method to 200 characters or less.').optional(),
  remarks: z.string().max(2000, 'Please keep the remarks to 2000 characters or less.').optional(),
  remarksMl: z.string().max(2000, 'Please keep the remarks to 2000 characters or less.').optional(),
  // Months this payment pays for ('YYYY-MM'): later months = advance, earlier months = arrears.
  periodFrom: z.string().optional(),
  periodTo: z.string().optional(),
}).superRefine((data, ctx) => {
  const message = periodError(data.periodFrom, data.periodTo);
  if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['periodTo'], message });
});

type VarisangyaFormData = z.infer<typeof varisangyaSchema>;

/** Outcome of a bulk save that did not fully succeed. */
interface SaveSummary {
  saved: number;
  total: number;
  failed: { name: string; message: string }[];
}

export default function CreateVarisangya() {
  const navigate = useNavigate();
  const { currentTenantId, user, isSuperAdmin } = useAuthStore();
  const tenantId = extractTenantId(user, currentTenantId);
  /* A super admin with no Mahallu picked in the tenant switcher has no
   * tenantId, known locally before they ever fill in the form. */
  const needsTenantSelection = isSuperAdmin && !tenantId;
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [createdInvoices, setCreatedInvoices] = useState<InvoiceDetails[]>([]);
  const [nextReceiptNo, setNextReceiptNo] = useState<string>('Loading...');
  const [tenantData, setTenantData] = useState<Tenant | null>(null);
  const [loadingTenant, setLoadingTenant] = useState(true);
  const [saveSummary, setSaveSummary] = useState<SaveSummary | null>(null);
  /* One idempotency key per (payer, payment date). Kept across submits, so
   * retrying the same selection after a failure re-sends the same ids and the
   * server returns the payments it already saved instead of creating them
   * again. A key is replaced if the amount changes (the server refuses one id
   * reused for a different amount) and dropped once a payment is known to be saved. */
  const requestIdsRef = useRef<RequestIdStore>(new Map());
  /* True while a partial failure is waiting for a retry: the failed payers stay
   * selected, and the amount must not be rewritten by the suggestion logic. */
  const retryPendingRef = useRef(false);
  const submittingRef = useRef(false);
  /* Until the admin picks months themselves, the months follow the payment date (a regular payment). */
  const periodTouchedRef = useRef(false);
  const {
    register,
    handleSubmit,
    watch,
    control,
    reset,
    setError,
    clearErrors,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<VarisangyaFormData>({
    resolver: zodResolver(varisangyaSchema),
    defaultValues: {
      familyIds: [],
      memberIds: [],
      paymentDate: new Date().toISOString().split('T')[0],
      periodFrom: monthKeyOfDate(new Date().toISOString().split('T')[0]),
      periodTo: monthKeyOfDate(new Date().toISOString().split('T')[0]),
    },
  });

  const selectedFamilyIds = watch('familyIds') || [];
  const selectedMemberIds = watch('memberIds') || [];
  const paymentDate = watch('paymentDate');
  const periodFrom = watch('periodFrom');
  const periodTo = watch('periodTo');
  const periodMonths = monthsInPeriod(periodFrom, periodTo);
  const periodCoverage =
    periodMonths > 0 && periodFrom && periodTo && paymentDate ? coverageOf(periodFrom, periodTo, paymentDate) : null;

  // A regular payment: the months follow the payment date until the admin chooses months.
  useEffect(() => {
    if (periodTouchedRef.current || !paymentDate) return;
    const month = monthKeyOfDate(paymentDate);
    setValue('periodFrom', month);
    setValue('periodTo', month);
  }, [paymentDate]);

  const setPeriod = (from: string, to: string) => {
    periodTouchedRef.current = true;
    setValue('periodFrom', from, { shouldValidate: true });
    setValue('periodTo', to, { shouldValidate: true });
  };
  const paymentMonth = monthKeyOfDate(paymentDate || new Date().toISOString().split('T')[0]);

  useEffect(() => {
    fetchTenantData();
    fetchFamilies();
    fetchMembers();
    fetchNextReceiptNo();
  }, []);

  useEffect(() => {
    if (
      (selectedFamilyIds.length > 0 || selectedMemberIds.length > 0) &&
      !loadingTenant &&
      tenantData &&
      families.length > 0
    ) {
      clearErrors('familyIds');
      if (!retryPendingRef.current) setSuggestedAmount();
    }
  }, [selectedFamilyIds, selectedMemberIds, tenantData, loadingTenant, families, members, periodMonths]);

  const fetchTenantData = async () => {
    try {
      setLoadingTenant(true);
      const { currentTenantId, user } = useAuthStore.getState();
      const tenantId = extractTenantId(user, currentTenantId);
      if (tenantId) {
        const tenant = await tenantService.getById(tenantId);
        setTenantData(tenant);
      }
    } catch (err) {
      logError('Error fetching tenant data', err);
    } finally {
      setLoadingTenant(false);
    }
  };

  const fetchFamilies = async () => {
    try {
      // No limit defaults to 10 rows server-side - fetch every page so this
      // picker offers every family, not just the first page.
      const all = await fetchAllPages<Family>((p) => familyService.getAll(p));
      setFamilies(all);
    } catch (err) {
      logError('Error fetching families', err);
      toast.error(errorMessage(err, { action: 'load families' }));
      setFamilies([]);
    }
  };

  const fetchMembers = async () => {
    try {
      // /members caps limit at 100 and 400s above it, so the old limit:10000
      // request always failed and left this payer picker empty.
      const all = await fetchAllPages<Member>((p) => memberService.getAll(p));
      setMembers(all);
    } catch (err) {
      logError('Error fetching members', err);
      toast.error(errorMessage(err, { action: 'load members' }));
    }
  };

  const fetchNextReceiptNo = async () => {
    try {
      const receiptNo = await collectibleService.getNextReceiptNo('varisangya');
      setNextReceiptNo(receiptNo || 'Auto-generated');
    } catch (err) {
      logError('Error fetching receipt number', err);
      setNextReceiptNo('Auto-generated');
    }
  };

  const gradeAmount = (grade?: string): number | undefined => {
    if (!grade) return undefined;
    const match = tenantData?.settings?.varisangyaGrades?.find(
      (g) => g.name?.trim().toLowerCase() === grade.trim().toLowerCase()
    );
    return match?.amount;
  };

  /** Monthly varisangya of a family (its grade) or a person (their own varisangya), as the dues page bills it. */
  const familyMonthly = (family?: Family): number =>
    gradeAmount(family?.varisangyaGrade) ?? tenantData?.settings?.varisangyaAmount ?? 0;
  const memberMonthly = (member?: Member): number => {
    const plan = member?.personalVarisangya;
    if (plan?.enabled) {
      if (plan.amount && plan.amount > 0) return plan.amount;
      const byGrade = gradeAmount(plan.grade);
      if (byGrade !== undefined) return byGrade;
    }
    return tenantData?.settings?.varisangyaAmount || 0;
  };

  /** Monthly rate of the first selected payer, used to suggest amount = rate x months. */
  const monthlyRate = (): number => {
    if (selectedFamilyIds.length > 0) return familyMonthly(families.find((f) => f.id === selectedFamilyIds[0]));
    if (selectedMemberIds.length > 0) return memberMonthly(members.find((m) => m.id === selectedMemberIds[0]));
    return 0;
  };

  const setSuggestedAmount = () => {
    if (!tenantData || loadingTenant) return;
    if (!families.length && !members.length) return;
    const suggestedAmount = monthlyRate() * Math.max(1, periodMonths);
    if (suggestedAmount > 0) {
      setValue('amount', Math.round(suggestedAmount * 100) / 100);
    }
  };

  const onSubmit = async (data: VarisangyaFormData) => {
    const familyIds = data.familyIds?.filter(Boolean) || [];
    const memberIds = data.memberIds?.filter(Boolean) || [];

    if (familyIds.length === 0 && memberIds.length === 0) {
      setError('familyIds', { type: 'manual', message: 'Select at least one family or member.' });
      return;
    }

    const { currentTenantId, user } = useAuthStore.getState();
    const tenantId = extractTenantId(user, currentTenantId);
    if (!tenantId) {
      setSubmitError('Please select a Mahallu from the top menu before recording a payment.');
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      setSubmitError(null);
      clearErrors('familyIds');
      setSaveSummary(null);
      // A retry keeps the receipts already issued on screen; a fresh attempt starts clean.
      const isRetry = retryPendingRef.current;
      if (!isRetry) setCreatedInvoices([]);

      const payloadBase = {
        tenantId,
        amount: data.amount,
        paymentDate: data.paymentDate,
        paymentMethod: data.paymentMethod,
        remarks: data.remarks,
        remarksMl: data.remarksMl,
        periodFrom: data.periodFrom || undefined,
        periodTo: data.periodTo || undefined,
      };

      const familyMap = new Map(families.map((f) => [f.id, f]));
      const memberMap = new Map(members.map((m) => [m.id, m]));

      const items = [
        ...familyIds.map((familyId) => ({
          kind: 'family' as const,
          id: familyId,
          name: toTitleCase(familyMap.get(familyId)?.houseName) || 'Unknown family',
          key: `family:${familyId}|${data.paymentDate}|${data.periodFrom}|${data.periodTo}`,
          payload: { ...payloadBase, familyId },
        })),
        ...memberIds.map((memberId) => ({
          kind: 'member' as const,
          id: memberId,
          name: toTitleCase(memberMap.get(memberId)?.name) || 'Unknown member',
          key: `member:${memberId}|${data.paymentDate}|${data.periodFrom}|${data.periodTo}`,
          payload: { ...payloadBase, memberId },
        })),
      ];

      // One at a time, so receipt numbers stay in selection order. A failure
      // is recorded against its item and the rest still run.
      const invoices: InvoiceDetails[] = [];
      const failed: (typeof items[number] & { message: string })[] = [];
      for (const item of items) {
        try {
          const entry = await collectibleService.createVarisangya({
            ...item.payload,
            clientRequestId: requestIdFor(requestIdsRef.current, item.key, data.amount),
          });
          requestIdsRef.current.delete(item.key);
          const member = entry.memberId ? memberMap.get(entry.memberId as string) : undefined;
          const family = entry.familyId ? familyMap.get(entry.familyId as string) : undefined;
          invoices.push(
            varisangyaInvoice(
              entry,
              {
                label: item.kind === 'member' || member ? 'Member' : 'Family',
                name: toTitleCase(member?.name || family?.houseName) || item.name,
              },
              { mahalluName: tenantData?.name }
            )
          );
        } catch (err: any) {
          logError(`Error creating varisangya for ${item.kind} ${item.id}`, err);
          failed.push({ ...item, message: errorMessage(err, { action: 'save this payment' }) });
        }
      }

      if (invoices.length > 0) setCreatedInvoices((prev) => (isRetry ? [...prev, ...invoices] : invoices));

      if (failed.length === 0) {
        retryPendingRef.current = false;
        periodTouchedRef.current = false;
        requestIdsRef.current.clear();
        fetchNextReceiptNo();
        const today = new Date().toISOString().split('T')[0];
        reset({
          familyIds: [],
          memberIds: [],
          amount: undefined as unknown as number,
          paymentDate: today,
          paymentMethod: '',
          remarks: '',
          remarksMl: '',
          periodFrom: monthKeyOfDate(today),
          periodTo: monthKeyOfDate(today),
        });
        return;
      }

      // Partial (or total) failure: keep ONLY the payers that did not save
      // selected, so pressing Create Payment again retries exactly those.
      retryPendingRef.current = true;
      setValue(
        'familyIds',
        failed.filter((f) => f.kind === 'family').map((f) => f.id)
      );
      setValue(
        'memberIds',
        failed.filter((f) => f.kind === 'member').map((f) => f.id)
      );
      setSaveSummary({
        saved: items.length - failed.length,
        total: items.length,
        failed: failed.map((f) => ({ name: f.name, message: f.message })),
      });
      if (invoices.length > 0) fetchNextReceiptNo();
    } catch (err: any) {
      setSubmitError(errorMessage(err, { action: 'create varisangya payment. please try again' }));
      logError('Error creating varisangya', err);
    } finally {
      submittingRef.current = false;
    }
  };

  const getMemberFamilyId = (member: Member): string => {
    const f = member.familyId;
    if (typeof f === 'string') return f;
    if (f && typeof f === 'object')
      return (f as { id?: string }).id ?? String((f as { _id?: unknown })._id ?? '');
    return '';
  };

  const filteredMembers = useMemo(() => {
    if (selectedFamilyIds.length === 0) return members;
    return members.filter((member) => selectedFamilyIds.includes(getMemberFamilyId(member)));
  }, [members, selectedFamilyIds]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Create Varisangya Payment"
        description="Record a new varisangya payment"
        breadcrumbs={[{ label: 'Varisangyas', path: '/collectibles/varisangya' }]}
      />

      {needsTenantSelection ? (
        <Card className="space-y-4">
          <Alert variant="info" title="Select a Mahallu first">
            Please select a Mahallu from the top menu before recording a payment.
          </Alert>
        </Card>
      ) : (
      <form onSubmit={handleSubmit(onSubmit)}>
        <Card className="space-y-4">
          {submitError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm dark:bg-red-900 dark:border-red-700 dark:text-red-200">
              {submitError}
            </div>
          )}

          {saveSummary && (
            <Alert
              variant={saveSummary.saved > 0 ? 'warning' : 'error'}
              title={`${saveSummary.saved} of ${saveSummary.total} saved`}
            >
              <p>
                {saveSummary.failed.length === 1 ? 'This payment' : 'These payments'} could not be saved and{' '}
                {saveSummary.failed.length === 1 ? 'is' : 'are'} still selected below. Press Create Payment to
                retry; payments that were saved will not be created twice.
              </p>
              <ul className="mt-2 list-disc space-y-0.5 pl-5">
                {saveSummary.failed.map((item, index) => (
                  <li key={`${item.name}-${index}`}>
                    <span className="font-medium">{item.name}</span>: {item.message}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Controller
              control={control}
              name="familyIds"
              render={({ field }) => (
                <MultiSelect
                  label="Families (Optional)"
                  options={families.map((family) => {
                    const monthly = tenantData ? familyMonthly(family) : 0;
                    return {
                      value: family.id,
                      label: `${toTitleCase(family.houseName)}${monthly > 0 ? ` - ₹${monthly}/month` : ''}`,
                    };
                  })}
                  value={field.value || []}
                  onChange={field.onChange}
                  error={errors.familyIds?.message}
                  placeholder="Select families"
                  showSelectAll
                  disabled={loadingTenant}
                />
              )}
            />
            <Controller
              control={control}
              name="memberIds"
              render={({ field }) => (
                <MultiSelect
                  label="Members - personal varisangya (Optional)"
                  options={filteredMembers.map((member) => {
                    const own = member.personalVarisangya?.enabled ? memberMonthly(member) : 0;
                    return {
                      value: member.id,
                      label: `${toTitleCase(member.name)} (${toTitleCase(member.familyName)})${own > 0 ? ` - own ₹${own}/month` : ''}`,
                    };
                  })}
                  value={field.value || []}
                  onChange={field.onChange}
                  placeholder="Select members"
                  showSelectAll
                  disabled={loadingTenant}
                />
              )}
            />
            <div className="md:col-span-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-foreground">Months this payment is for</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Pick later months for an advance payment, earlier months for arrears.
                  </p>
                </div>
                {periodCoverage && (
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${COVERAGE_CLASSES[periodCoverage]}`}>
                    {COVERAGE_LABELS[periodCoverage]}
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setPeriod(paymentMonth, paymentMonth)}>
                  Payment month
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPeriod(addMonths(paymentMonth, 1), addMonths(paymentMonth, 3))}>
                  Next 3 months
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPeriod(paymentMonth, addMonths(paymentMonth, 11))}>
                  12 months from now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPeriod(`${paymentMonth.slice(0, 4)}-01`, `${paymentMonth.slice(0, 4)}-12`)}
                >
                  Whole year {paymentMonth.slice(0, 4)}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const last = String(Number(paymentMonth.slice(0, 4)) - 1);
                    setPeriod(`${last}-01`, `${last}-12`);
                  }}
                >
                  Last year {Number(paymentMonth.slice(0, 4)) - 1}
                </Button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="From month"
                  type="month"
                  value={periodFrom || ''}
                  onChange={(e) => setPeriod(e.target.value, periodTo || e.target.value)}
                />
                <Input
                  label="To month"
                  type="month"
                  value={periodTo || ''}
                  onChange={(e) => setPeriod(periodFrom || e.target.value, e.target.value)}
                  error={errors.periodTo?.message}
                />
              </div>
              {periodMonths > 0 && (
                <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                  {periodLabel(periodFrom, periodTo)}
                  {monthlyRate() > 0 && ` · ₹${monthlyRate().toLocaleString('en-IN')} × ${periodMonths} = ₹${(monthlyRate() * periodMonths).toLocaleString('en-IN')}`}
                </p>
              )}
            </div>
            <Input
              label="Amount (per invoice)"
              type="number"
              step="0.01"
              {...register('amount', { valueAsNumber: true })}
              error={errors.amount?.message}
              required
              placeholder="Amount"
              helperText="This amount will be used for each selected family/member"
            />
            <Input
              label="Payment Date"
              type="date"
              {...register('paymentDate')}
              error={errors.paymentDate?.message}
              required
            />
            <Select
              label="Payment Method"
              options={[
                { value: '', label: 'Select Method' },
                { value: 'cash', label: 'Cash' },
                { value: 'bank', label: 'Bank Transfer' },
                { value: 'cheque', label: 'Cheque' },
                { value: 'online', label: 'Online' },
              ]}
              {...register('paymentMethod')}
            />
            <Input
              label="Next Receipt No."
              value={nextReceiptNo}
              disabled
              helperText="Each payment will increment this number."
            />
            <Input label="Remarks" {...register('remarks')} placeholder="Remarks" className="md:col-span-2" />
            <div className="hidden">
              <Input
                label="Remarks (Malayalam)"
                {...register('remarksMl')}
                placeholder="കുറിപ്പ്"
                className="md:col-span-2 font-malayalam"
              />
            </div>
          </div>

          <div className="flex gap-2 flex-col-reverse sm:flex-row sm:justify-end sm:gap-4 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button type="button" variant="outline" onClick={() => navigate('/collectibles/varisangya')}>
              <FiX className="h-4 w-4 mr-2" />
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              <FiSave className="h-4 w-4 mr-2" />
              Create Payment
            </Button>
          </div>
        </Card>
      </form>
      )}

      {createdInvoices.length > 0 && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-foreground">Created Invoices</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Download receipts for the new payments
              </p>
            </div>
            <Button variant="outline" onClick={() => navigate('/collectibles/varisangya')}>
              Go to Varisangyas
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {createdInvoices.map((invoice, index) => (
              <div
                key={`${invoice.receiptNo || 'invoice'}-${index}`}
                className="flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-700 px-4 py-3"
              >
                <div>
                  <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {toTitleCase(invoice.payerName)}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    Receipt: {invoice.receiptNo || 'Auto-generated'}
                  </div>
                </div>
                <Button variant="outline" onClick={() => downloadInvoicePdf(invoice)}>
                  Download PDF
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
