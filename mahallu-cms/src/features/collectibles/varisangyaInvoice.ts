import { useEffect, useState } from 'react';
import type { Varisangya } from '@/services/collectibleService';
import type { InvoiceDetails } from '@/utils/invoiceUtils';
import { COVERAGE_LABELS, periodLabel } from '@/utils/varisangyaPeriod';
import { tenantService } from '@/services/tenantService';
import { useAuthStore } from '@/store/authStore';
import { getTenantId } from '@/utils/tenantHelper';

/** The months-covered lines of a varisangya receipt. */
export const periodFields = (entry: Partial<Pick<Varisangya, 'periodFrom' | 'periodTo' | 'coverage'>>) => ({
  period: periodLabel(entry.periodFrom, entry.periodTo) || undefined,
  paymentType: entry.coverage && entry.coverage !== 'regular' ? COVERAGE_LABELS[entry.coverage] : undefined,
});

/** Receipt details for a varisangya payment, with the months it pays for and advance / arrears. */
export const varisangyaInvoice = (
  entry: Pick<Varisangya, 'receiptNo' | 'amount' | 'paymentDate' | 'paymentMethod' | 'remarks' | 'periodFrom' | 'periodTo' | 'coverage'>,
  payer: { label: string; name: string },
  opts: { title?: string; mahalluName?: string } = {}
): InvoiceDetails => ({
  title: opts.title ?? 'Varisangya Receipt',
  receiptNo: entry.receiptNo,
  payerLabel: payer.label,
  payerName: payer.name,
  amount: entry.amount,
  paymentDate: entry.paymentDate,
  paymentMethod: entry.paymentMethod,
  remarks: entry.remarks,
  ...periodFields(entry),
  mahalluName: opts.mahalluName,
});

/** Name of the Mahallu the screen works in (the admin's own, or the one a super admin picked). */
export function useMahalluName(): string | undefined {
  const { user, currentTenantId } = useAuthStore();
  const tenantId = getTenantId(user, currentTenantId);
  const [name, setName] = useState<string | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!tenantId) {
      setName(undefined);
      return;
    }
    tenantService
      .getById(tenantId)
      .then((t) => alive && setName(t?.name))
      .catch(() => alive && setName(undefined));
    return () => {
      alive = false;
    };
  }, [tenantId]);
  return name;
}
