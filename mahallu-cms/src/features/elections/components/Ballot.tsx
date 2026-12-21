import { useMemo, useState } from 'react';
import { FiCheckSquare, FiSearch, FiX } from 'react-icons/fi';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import AppSelect from '@/components/ui/AppSelect';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { toTitleCase } from '@/utils/format';
import type { BallotCandidate, BallotFamily } from '@/services/electionService';

interface BallotProps {
  candidates: BallotCandidate[];
  families: BallotFamily[];
  slots: number;
  /** Casts the vote. Throwing keeps the ballot open (the caller shows the error). */
  onSubmit: (candidateIds: string[]) => Promise<void>;
  /** Shows the candidates without checkboxes, these ticked (a vote already cast). */
  readOnlyChoices?: string[];
}

const ALL = '__all';

/**
 * The ballot: every eligible member but the voter (the API leaves them out), with a search, a family filter and
 * "chosen only". The vote fills every slot (fewer only if fewer candidates are left) and is confirmed with the
 * chosen names before it is cast (a vote can't be changed).
 */
export default function Ballot({ candidates, families, slots, onSubmit, readOnlyChoices }: BallotProps) {
  const readOnly = Array.isArray(readOnlyChoices);
  const [selected, setSelected] = useState<string[]>(readOnlyChoices ?? []);
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState(ALL);
  const [chosenOnly, setChosenOnly] = useState(readOnly);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const byId = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const familyOptions = useMemo(
    () => [
      { value: ALL, label: 'All families' },
      ...families.map((f) => ({ value: f.id, label: `${toTitleCase(f.name)}${f.code ? ` (${f.code})` : ''}` })),
    ],
    [families]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return candidates.filter((c) => {
      if (chosenOnly && !selected.includes(c.id)) return false;
      if (family !== ALL && c.familyId !== family) return false;
      if (!q) return true;
      return [c.name, c.nameMl, c.memberCode, c.familyName, c.familyCode].some((v) => v && v.toLowerCase().includes(q));
    });
  }, [candidates, search, family, chosenOnly, selected]);

  const required = Math.min(slots, candidates.length);
  const full = selected.length >= required;
  const toggle = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : current.length >= required ? current : [...current, id]));

  const cast = async () => {
    try {
      setSubmitting(true);
      await onSubmit(selected);
      setConfirming(false);
    } catch {
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Counter and the chosen names */}
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">
            {readOnly ? 'Your vote' : `${selected.length} of ${required} chosen`}
            {!readOnly && selected.length > 0 && (
              <span className="ml-2 text-muted-foreground">{full ? '(every place filled)' : `(choose ${required - selected.length} more)`}</span>
            )}
          </p>
          {!readOnly && selected.length > 0 && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelected([])}>
              Clear all
            </Button>
          )}
        </div>
        {selected.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {selected.map((id) => (
              <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                {toTitleCase(byId.get(id)?.name) || 'Member'}
                {!readOnly && (
                  <button type="button" onClick={() => toggle(id)} aria-label={`Remove ${byId.get(id)?.name || 'member'}`} className="rounded-full hover:bg-primary/20">
                    <FiX className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            Tick {required} member{required === 1 ? '' : 's'} from the list, one for every place. You can't choose yourself.
          </p>
        )}
      </div>

      {/* Search and filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_16rem]">
        <div className="relative">
          <FiSearch className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, member ID or family"
            aria-label="Search members"
            className="pl-9"
          />
        </div>
        <AppSelect value={family} onChange={setFamily} options={familyOptions} />
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" className="h-4 w-4" aria-label="Show chosen only" checked={chosenOnly} onChange={(e) => setChosenOnly(e.target.checked)} />
        Show chosen only
      </label>

      {/* Candidates */}
      <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-border">
        {visible.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No member matches. Try another name or family.</p>
        ) : (
          <ul className="divide-y divide-border">
            {visible.map((c) => {
              const checked = selected.includes(c.id);
              const disabled = readOnly || (!checked && full);
              return (
                <li key={c.id} className={checked ? 'bg-primary/5' : undefined}>
                  <label className={`flex min-h-11 items-center gap-3 px-3 py-1 ${disabled && !checked ? 'opacity-60' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      className="h-5 w-5 flex-shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(c.id)}
                      aria-label={c.name}
                    />
                    <span className="min-w-0 flex-1 py-1.5">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {toTitleCase(c.name)}
                        {c.nameMl && <span className="ml-2 font-malayalam text-muted-foreground">{c.nameMl}</span>}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[c.memberCode, c.familyName && toTitleCase(c.familyName), c.familyCode, c.age != null ? `${c.age} yrs` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Showing {visible.length} of {candidates.length} members
      </p>

      {!readOnly && (
        <div className="flex justify-end">
          <Button type="button" icon={<FiCheckSquare />} disabled={required === 0 || selected.length !== required} onClick={() => setConfirming(true)}>
            Review and vote
          </Button>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirming}
        title="Cast your vote?"
        message={`You are voting for ${selected.length} member${selected.length === 1 ? '' : 's'}: ${selected
          .map((id) => toTitleCase(byId.get(id)?.name))
          .join(', ')}.`}
        consequence="A vote can't be changed after it is cast."
        confirmLabel="Cast vote"
        variant="primary"
        isLoading={submitting}
        onConfirm={cast}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
