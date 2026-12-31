import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { RiInformationLine, RiPencilLine } from 'react-icons/ri';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Segmented from '@/components/ui/Segmented';
import Skeleton from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import {
  NumberFormatCheck,
  NumberReset,
  NumberSeries,
  NumberingGroup,
  NumberingOverview,
  numberingService,
} from '@/services/numberingService';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { toast } from '@/store/toastStore';
import { cn } from '@/utils/cn';

const GROUPS: { id: NumberingGroup; label: string }[] = [
  { id: 'receipts', label: 'Receipts' },
  { id: 'vouchers', label: 'Vouchers' },
  { id: 'certificates', label: 'Certificates' },
  { id: 'records', label: 'IDs and case numbers' },
];

const RESET_LABEL: Record<NumberReset, string> = {
  never: 'Never restarts',
  yearly: 'Restarts every January',
  financial_year: 'Restarts every April',
};

const RESET_OPTIONS: { value: NumberReset; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'yearly', label: 'Every year' },
  { value: 'financial_year', label: 'Every financial year' },
];

const RESET_HINT: Record<NumberReset, string> = {
  never: 'The running number keeps going up.',
  yearly: 'Starts again from 1 every January. The pattern must show the year: {YYYY} or {YY}.',
  financial_year: 'Starts again from 1 every April. The pattern must show the financial year: {FY}.',
};

/** The parts a pattern can use, with what each one writes today. */
function patternParts(code: string) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const fyStart = month >= 4 ? year : year - 1;
  return [
    { token: '{SEQ}', example: '42', label: 'running number' },
    { token: '{SEQ:4}', example: '0042', label: 'running number, 4 digits' },
    { token: '{YYYY}', example: String(year), label: 'year' },
    { token: '{YY}', example: String(year % 100).padStart(2, '0'), label: 'short year' },
    { token: '{MM}', example: String(month).padStart(2, '0'), label: 'month' },
    { token: '{FY}', example: `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`, label: 'financial year' },
    { token: '{CODE}', example: code || 'code', label: 'Mahallu code' },
  ];
}

/* ------------------------------------------------------------------ editor */

function NumberFormatEditor({
  series,
  code,
  onClose,
  onSaved,
}: {
  series: NumberSeries;
  code: string;
  onClose: () => void;
  onSaved: (updated: NumberSeries) => void;
}) {
  const [pattern, setPattern] = useState(series.pattern);
  const [reset, setReset] = useState<NumberReset>(series.reset);
  const [next, setNext] = useState(String(series.next));
  // Until the admin types a next number, the series continues where it is (the server says from where).
  const [nextTouched, setNextTouched] = useState(false);
  const [check, setCheck] = useState<NumberFormatCheck | null>(null);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDefault, setConfirmDefault] = useState(false);
  const [resetting, setResetting] = useState(false);
  const patternRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const ids = { pattern: useId(), patternHint: useId(), next: useId(), nextHint: useId(), result: useId() };
  const parts = useMemo(() => patternParts(code), [code]);

  const requestedNext = nextTouched && next.trim() !== '' ? Number(next) : undefined;
  // `next` only matters to the check once the admin has typed one.
  const nextForCheck = nextTouched ? next : '';

  // Check the format as it is typed (debounced); the server says what is wrong and which number comes next.
  useEffect(() => {
    const id = ++requestRef.current;
    setChecking(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await numberingService.preview(series.id, { pattern: pattern.trim(), reset, next: requestedNext });
        if (id !== requestRef.current) return;
        setCheck(result);
        if (!nextTouched && !result.problem) setNext(String(result.next));
      } catch (err) {
        if (id !== requestRef.current) return;
        setCheck({ problem: errorMessage(err, { action: 'check this pattern' }), next: 0, minNext: 0, nextFormatted: '' });
      } finally {
        if (id === requestRef.current) setChecking(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
    // requestedNext and nextTouched are both read through nextForCheck.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.id, pattern, reset, nextForCheck]);

  const insert = (token: string) => {
    const input = patternRef.current;
    const start = input?.selectionStart ?? pattern.length;
    const end = input?.selectionEnd ?? pattern.length;
    const value = pattern.slice(0, start) + token + pattern.slice(end);
    setPattern(value);
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const dirty = pattern.trim() !== series.pattern || reset !== series.reset || requestedNext !== undefined;
  const problem = check?.problem ?? null;
  const canSave = dirty && !checking && !problem && !saving;

  const save = async () => {
    if (!canSave) return;
    try {
      setSaving(true);
      const updated = await numberingService.save(series.id, { pattern: pattern.trim(), reset, next: requestedNext });
      toast.success(`${series.label} numbering saved`);
      onSaved(updated);
    } catch (err) {
      toast.error(errorMessage(err, { action: 'save this number format' }));
    } finally {
      setSaving(false);
    }
  };

  const useDefault = async () => {
    try {
      setResetting(true);
      const updated = await numberingService.reset(series.id);
      toast.success(`${series.label} numbering set back to the default`);
      setConfirmDefault(false);
      onSaved(updated);
    } catch (err) {
      toast.error(errorMessage(err, { action: 'reset this number format' }));
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title={`${series.label} numbering`}
        description={series.hint}
        size="lg"
        disableBackdropClose={dirty}
        footer={
          <div className="flex w-full flex-wrap items-center gap-2">
            {series.custom && (
              <Button variant="ghost" size="sm" onClick={() => setConfirmDefault(true)} disabled={saving}>
                Use default format
              </Button>
            )}
            <div className="ml-auto flex gap-2">
              <Button variant="outline" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={save} isLoading={saving} loadingText="Saving" disabled={!canSave}>
                Save format
              </Button>
            </div>
          </div>
        }
      >
        <form
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {/* Pattern */}
          <div>
            <label htmlFor={ids.pattern} className="text-sm font-medium text-foreground">
              Pattern
            </label>
            <input
              id={ids.pattern}
              ref={patternRef}
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              maxLength={40}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${ids.patternHint} ${ids.result}`}
              aria-invalid={Boolean(problem) || undefined}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-card px-3 font-mono text-base tracking-wide text-foreground shadow-sm transition-colors focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/10 aria-[invalid=true]:border-destructive"
            />
            <p id={ids.patternHint} className="mt-1.5 text-xs text-muted-foreground">
              Text plus the parts below. Use letters, digits and - _ .{series.allowSlash ? ' /' : ''} between them.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Insert a part into the pattern">
              {parts.map((part) => (
                <button
                  key={part.token}
                  type="button"
                  onClick={() => insert(part.token)}
                  title={`Insert ${part.token}: ${part.label}`}
                  aria-label={`Insert ${part.token}, ${part.label}, for example ${part.example}`}
                  className="inline-flex items-baseline gap-1.5 rounded-md border border-border bg-subtle px-2 py-1 text-xs transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono font-semibold text-foreground">{part.token}</span>
                  <span className="text-muted-foreground">{part.example}</span>
                </button>
              ))}
            </div>
            {series.requiresCode && (
              <p className="mt-3 flex gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-muted-foreground">
                <RiInformationLine className="mt-px h-4 w-4 flex-shrink-0 text-primary" aria-hidden="true" />
                <span>
                  Certificate numbers must include {'{CODE}'} (yours is <span className="font-mono font-semibold text-foreground">{code}</span>)
                  so they never match another Mahallu&apos;s certificates. They appear in the QR verification link, so they cannot contain /.
                </span>
              </p>
            )}
          </div>

          {/* Restart */}
          <div>
            <p className="text-sm font-medium text-foreground">
              Start again from 1
            </p>
            <Segmented<NumberReset>
              className="mt-1.5"
              aria-label="Start again from 1"
              options={RESET_OPTIONS}
              value={reset}
              onChange={setReset}
            />
            <p className="mt-1.5 text-xs text-muted-foreground">{RESET_HINT[reset]}</p>
          </div>

          {/* Next number */}
          <div className="max-w-xs">
            <label htmlFor={ids.next} className="text-sm font-medium text-foreground">
              Next running number
            </label>
            <input
              id={ids.next}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={next}
              onChange={(event) => {
                setNext(event.target.value);
                setNextTouched(true);
              }}
              aria-describedby={ids.nextHint}
              className="mt-1.5 h-10 w-full rounded-lg border border-border bg-card px-3 text-sm tabular-nums text-foreground shadow-sm transition-colors focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/10"
            />
            <p id={ids.nextHint} className="mt-1.5 text-xs text-muted-foreground">
              {nextTouched
                ? 'The series continues from this number.'
                : 'Where the series is now. Change it to continue from another number.'}
              {check && check.minNext > 1 && ` Numbers below ${check.minNext} are already used in this pattern.`}
            </p>
          </div>

          {/* Result */}
          <div
            id={ids.result}
            aria-live="polite"
            className={cn(
              'rounded-xl border px-4 py-3',
              problem ? 'border-destructive/30 bg-destructive/5' : 'border-primary/20 bg-primary/5'
            )}
          >
            {problem ? (
              <p className="text-sm text-destructive">{problem}</p>
            ) : (
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm text-muted-foreground">Next number will be</span>
                <span className={cn('font-mono text-lg font-semibold tracking-wide text-foreground', checking && 'opacity-50')}>
                  {check?.nextFormatted || series.nextFormatted}
                </span>
              </div>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Default: <span className="font-mono">{series.defaultPattern}</span>, {RESET_LABEL[series.defaultReset].toLowerCase()}. Numbers
            already issued keep their number; only new ones follow this format.
          </p>
          {/* Enter in a field saves. */}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={confirmDefault}
        title={`Use the default ${series.label.toLowerCase()} format?`}
        message={`New numbers will be written as ${series.defaultPattern} again.`}
        consequence="Numbering continues after the highest number already issued in the default format. Numbers already issued do not change."
        confirmLabel="Use default"
        variant="primary"
        isLoading={resetting}
        onConfirm={useDefault}
        onCancel={() => setConfirmDefault(false)}
      />
    </>
  );
}

/* --------------------------------------------------------------- the list */

function SeriesRow({ series, onEdit }: { series: NumberSeries; onEdit: () => void }) {
  return (
    <li className="grid grid-cols-1 gap-x-6 gap-y-2 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{series.label}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="font-mono">{series.pattern}</span>
          <span aria-hidden="true">·</span>
          <span>{RESET_LABEL[series.reset]}</span>
          {!series.custom && <span className="rounded bg-subtle px-1.5 py-px text-xs font-medium">Default</span>}
        </p>
      </div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">Next</p>
        <p className="truncate font-mono text-sm font-semibold text-foreground" title={series.nextFormatted}>
          {series.nextFormatted}
        </p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        icon={<RiPencilLine />}
        onClick={onEdit}
        aria-label={`Edit ${series.label} numbering`}
        className="justify-self-start text-primary hover:bg-primary/5 hover:text-primary sm:justify-self-end"
      >
        Edit
      </Button>
    </li>
  );
}

/**
 * Settings > Numbering: how this Mahallu's receipts, vouchers, certificates, family ids and case
 * numbers are written. Each series is saved on its own (not with the page's Save button).
 */
export default function NumberingSettings() {
  const [overview, setOverview] = useState<NumberingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<NumberSeries | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      setOverview(await numberingService.list());
    } catch (err) {
      setLoadError(loadErrorMessage(err, 'number formats'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading && !overview) {
    return (
      <div className="space-y-3" aria-busy="true">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (loadError || !overview) {
    return <EmptyState variant="error" entity="number formats" description={loadError ?? undefined} action={{ label: 'Try again', onClick: load }} />;
  }

  return (
    <>
      <div className="space-y-6">
        {GROUPS.map((group) => {
          const rows = overview.series.filter((s) => s.group === group.id);
          if (rows.length === 0) return null;
          return (
            <div key={group.id}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h3>
              <ul className="mt-1 divide-y divide-border">
                {rows.map((series) => (
                  <SeriesRow key={series.id} series={series} onEdit={() => setEditing(series)} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {editing && (
        <NumberFormatEditor
          key={editing.id}
          series={editing}
          code={overview.code}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setOverview((current) =>
              current ? { ...current, series: current.series.map((s) => (s.id === updated.id ? updated : s)) } : current
            );
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
