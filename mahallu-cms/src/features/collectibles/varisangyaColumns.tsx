import { FiEdit2, FiDownload, FiCheckCircle, FiTrash2 } from 'react-icons/fi';

import ActionsMenu from '@/components/ui/ActionsMenu';
import StatusBadge from '@/components/ui/StatusBadge';
import { TableColumn } from '@/types';
import { Varisangya } from '@/services/collectibleService';
import { formatDate, toTitleCase } from '@/utils/format';
import { COVERAGE_CLASSES, COVERAGE_LABELS, periodLabel } from '@/utils/varisangyaPeriod';

interface VarisangyaColumnDeps {
  openEdit: (row: Varisangya) => void;
  handleViewPdf: (row: Varisangya) => void;
  onVerify?: (row: Varisangya) => void;
  onDelete?: (row: Varisangya) => void;
}

/**
 * Table config split out of VarisangyaList to keep the page under 500 lines.
 *
 * Column widths add up to 56.5rem. The table uses a fixed layout, whose width is the greater of its
 * container and the sum of its columns, so a larger sum (these used to total 75.5rem) forces a sideways
 * scroll inside the card on every laptop and desktop. Cells wrap to two lines, so the narrower columns
 * lose nothing.
 */
export const getPayerName = (row: Varisangya): string => {
  const m = row.memberId;
  const f = row.familyId;
  if (m && typeof m === 'object' && m.name) return m.name;
  if (f && typeof f === 'object' && f.houseName) return f.houseName;
  return '-';
};

export const getFamilyName = (row: Varisangya): string => {
  const f = row.familyId;
  const m = row.memberId;
  if (f && typeof f === 'object' && f.houseName) return f.houseName;
  const member = m && typeof m === 'object' ? (m as Record<string, unknown>) : null;
  if (member?.familyName && typeof member.familyName === 'string') return member.familyName as string;
  const memberFamily = member?.familyId as { houseName?: string } | undefined;
  if (memberFamily?.houseName) return memberFamily.houseName;
  return '-';
};

export const buildVarisangyaColumns = ({
  openEdit,
  handleViewPdf,
  onVerify,
  onDelete,
}: VarisangyaColumnDeps): TableColumn<Varisangya>[] => [
  {
    key: 'name',
    label: 'Name',
    sortable: false,
    width: '8.5rem',
    render: (_, row) => <span className="font-medium text-foreground">{toTitleCase(getPayerName(row))}</span>,
  },
  { key: 'familyName', label: 'Family name', sortable: false, priority: 'secondary', width: '8rem', render: (_, row) => toTitleCase(getFamilyName(row)) },
  {
    key: 'amount',
    label: 'Amount',
    width: '7rem',
    align: 'right',
    sortable: true,
    render: (amount) => `₹${amount?.toLocaleString('en-IN') || 0}`,
  },
  {
    key: 'paymentDate',
    label: 'Payment date',
    sortable: true,
    width: '8.5rem',
    render: (date) => formatDate(date),
  },
  {
    key: 'periodFrom',
    label: 'For months',
    sortable: false,
    width: '9.5rem',
    render: (_, row) =>
      row.periodFrom && row.periodTo ? (
        <div className="space-y-0.5">
          <div className="text-xs text-foreground">{periodLabel(row.periodFrom, row.periodTo, false)}</div>
          {row.coverage && row.coverage !== 'regular' && (
            <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${COVERAGE_CLASSES[row.coverage]}`}>
              {COVERAGE_LABELS[row.coverage]}
            </span>
          )}
        </div>
      ) : (
        <span className="text-gray-400">—</span>
      ),
  },
  { key: 'paymentMethod', label: 'Method', sortable: true, priority: 'secondary', width: '7.5rem' },
  {
    key: 'receiptNo',
    label: 'Receipt no.',
    sortable: true,
    priority: 'secondary',
    width: '7rem',
    render: (receiptNo) => receiptNo || '—',
  },
  {
    key: 'status',
    label: 'Status',
    sortable: true,
    width: '7rem',
    render: (status) => <StatusBadge status={status || 'verified'} />,
  },
  {
    key: 'actions',
    label: '',
    width: '3rem',
    align: 'right',
    sortable: false,
    render: (_, row) => (
      <div onClick={(e) => e.stopPropagation()}>
        <ActionsMenu
          label={`Actions for ${toTitleCase(getPayerName(row))}`}
          items={[
            {
              label: 'Edit payment',
              icon: <FiEdit2 className="h-4 w-4" />,
              onClick: () => openEdit(row),
            },
            {
              label: 'View/Download PDF',
              icon: <FiDownload className="h-4 w-4" />,
              onClick: () => handleViewPdf(row),
            },
            ...(row.status === 'pending' && onVerify
              ? [
                  {
                    label: 'Verify payment',
                    icon: <FiCheckCircle className="h-4 w-4" />,
                    onClick: () => onVerify(row),
                  },
                ]
              : []),
            ...(onDelete
              ? [
                  {
                    label: 'Delete payment',
                    icon: <FiTrash2 className="h-4 w-4" />,
                    variant: 'danger' as const,
                    onClick: () => onDelete(row),
                  },
                ]
              : []),
          ]}
        />
      </div>
    ),
  },
];
