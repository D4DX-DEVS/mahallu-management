import { FiTrash2 } from 'react-icons/fi';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import SearchableSelect, { SearchableSelectOption } from '@/components/ui/SearchableSelect';
import { BearerRow, ROLE_OPTIONS, duplicateRoleIn } from './officeBearers';

interface OfficeBearerRowsProps {
  rows: BearerRow[];
  onChange: (rows: BearerRow[]) => void;
  memberOptions: SearchableSelectOption[];
  /** Past terms may name someone who is not in the member list. */
  allowTypedName?: boolean;
}

export default function OfficeBearerRows({
  rows,
  onChange,
  memberOptions,
  allowTypedName = false,
}: OfficeBearerRowsProps) {
  const duplicateRole = duplicateRoleIn(rows);
  const update = (key: number, patch: Partial<BearerRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
        No office bearers yet. Use “Add office bearer” to assign roles.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li
          key={row.key}
          className="grid grid-cols-1 items-end gap-3 rounded-lg border border-border bg-subtle/40 p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]"
        >
          <Select
            label="Role"
            value={row.role}
            options={[{ value: '', label: 'Choose a role' }, ...ROLE_OPTIONS]}
            onChange={(e) => update(row.key, { role: e.target.value })}
            error={duplicateRole && row.role === duplicateRole ? `Only one ${duplicateRole}` : undefined}
          />
          {row.typed ? (
            <Input
              label="Name"
              placeholder="Type the person's name"
              value={row.memberName}
              maxLength={200}
              onChange={(e) => update(row.key, { memberName: e.target.value })}
            />
          ) : (
            <SearchableSelect
              label="Member"
              placeholder="Search members"
              value={row.member}
              options={memberOptions}
              onChange={(value) => update(row.key, { member: value })}
            />
          )}
          {allowTypedName && (
            <button
              type="button"
              onClick={() => update(row.key, { typed: !row.typed })}
              className="-mt-1.5 justify-self-start text-xs font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none sm:col-start-2 sm:row-start-2"
            >
              {row.typed ? 'Pick from members instead' : 'Not in the member list? Type a name'}
            </button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${row.role || 'office bearer'}`}
            title="Remove"
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
            className="text-muted-foreground hover:text-destructive sm:col-start-3 sm:row-start-1"
          >
            <FiTrash2 className="h-4 w-4" />
          </Button>
        </li>
      ))}
    </ul>
  );
}
