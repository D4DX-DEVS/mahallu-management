import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FiAward, FiPlus, FiRefreshCw, FiSave } from 'react-icons/fi';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import DatePicker from '@/components/ui/DatePicker';
import Alert from '@/components/ui/Alert';
import { PageSkeleton } from '@/components/ui/Skeleton';
import PageHeader from '@/components/layout/PageHeader';
import { ROUTES } from '@/constants/routes';
import { committeeService } from '@/services/committeeService';
import { memberService } from '@/services/memberService';
import { fetchAllPages } from '@/services/api';
import { Committee, Member } from '@/types';
import { toast } from '@/store/toastStore';
import { errorMessage, loadErrorMessage } from '@/utils/errors';
import { formatDate, toTitleCase } from '@/utils/format';
import OfficeBearerRows from '../components/OfficeBearerRows';
import { BearerRow, newRow, prepareRows, rowsFromBearers } from '../components/officeBearers';
import StartNewTermModal from '../components/StartNewTermModal';
import PreviousCommittees from '../components/PreviousCommittees';
import type { ElectedHandoff } from '@/features/elections/components/AddToCommitteeModal';

const toDateInput = (value?: string) => (value ? value.slice(0, 10) : '');

/** Rows for elected members (from an election's result) not already on the committee; the admin picks each role. */
const withElected = (rows: BearerRow[], elected?: ElectedHandoff | null): BearerRow[] => {
  if (!elected?.members?.length) return rows;
  const present = new Set(rows.map((row) => row.member).filter(Boolean));
  // Empty placeholder rows (a new committee's President / Secretary / Treasurer) give way to the elected members.
  const kept = rows.filter((row) => row.member || (row.typed && row.memberName.trim()));
  return [...kept, ...elected.members.filter((m) => !present.has(m.id)).map((m) => newRow('', m.id))];
};

/**
 * The Mahallu's own governing committee: one current term per Mahallu, with
 * its office bearers (President, Secretary, Treasurer, ...). Starting a new
 * term moves the current one to Previous committees. Other committees stay on
 * the Committees list.
 */
export default function MahalluCommittee() {
  const location = useLocation();
  /** Members elected in an election, handed over from its result page. */
  const elected = (location.state as { elected?: ElectedHandoff } | null)?.elected ?? null;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isNew, setIsNew] = useState(true);
  /** The current committee as last loaded or saved. */
  const [saved, setSaved] = useState<Committee | null>(null);
  const [showNewTerm, setShowNewTerm] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState('Mahallu Committee');
  const [nameMl, setNameMl] = useState('');
  const [termStartDate, setTermStartDate] = useState('');
  const [termEndDate, setTermEndDate] = useState('');
  const [rows, setRows] = useState<BearerRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [committee, allMembers] = await Promise.all([
          committeeService.getMahallu(),
          fetchAllPages((params) => memberService.getAll(params)),
        ]);
        if (cancelled) return;
        setMembers(allMembers);
        if (committee) {
          applyCommittee(committee);
        } else {
          setRows(withElected([newRow('President'), newRow('Secretary'), newRow('Treasurer')], elected));
        }
      } catch (err) {
        if (!cancelled) setLoadError(loadErrorMessage(err, 'Mahallu committee'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const memberOptions = useMemo(
    () =>
      members.map((member) => ({
        value: member.id,
        label: toTitleCase(member.name),
        sublabel: [member.familyName && toTitleCase(member.familyName), member.phone].filter(Boolean).join(' · '),
      })),
    [members]
  );

  function applyCommittee(committee: Committee) {
    setIsNew(false);
    setSaved(committee);
    setName(committee.name || 'Mahallu Committee');
    setNameMl(committee.nameMl || '');
    setTermStartDate(toDateInput(committee.termStartDate));
    setTermEndDate(toDateInput(committee.termEndDate));
    setRows(withElected(rowsFromBearers(committee.officeBearers), elected));
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const prepared = prepareRows(rows);
    if ('error' in prepared) {
      toast.error(prepared.error);
      return;
    }
    if (termStartDate && termEndDate && termEndDate < termStartDate) {
      toast.error('The term end date must be after the start date.');
      return;
    }
    try {
      setSaving(true);
      const result = await committeeService.saveMahallu({
        name: name.trim() || 'Mahallu Committee',
        nameMl: nameMl.trim(),
        termStartDate: termStartDate || undefined,
        termEndDate: termEndDate || undefined,
        officeBearers: prepared.bearers,
      });
      setIsNew(false);
      setSaved(result);
      setRows((current) => current.filter((row) => row.role || row.typed || row.member));
      toast.success(`${result?.name || 'Mahallu committee'} saved`);
    } catch (err) {
      toast.error(errorMessage(err, { action: 'save the Mahallu committee' }));
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <PageHeader
      title="Mahallu committee"
      description="The governing body of this Mahallu and its office bearers."
      icon={FiAward}
      breadcrumbs={[{ label: 'Committees', path: ROUTES.COMMITTEES.LIST }]}
      actions={
        saved ? (
          <Button type="button" variant="outline" icon={<FiRefreshCw />} onClick={() => setShowNewTerm(true)}>
            Start new term
          </Button>
        ) : undefined
      }
    />
  );

  const savedEnd = toDateInput(saved?.termEndDate);
  const termOver = !!savedEnd && savedEnd < new Date().toISOString().slice(0, 10);

  if (loading) return <PageSkeleton />;

  if (loadError) {
    return (
      <div className="space-y-4">
        {header}
        <Alert variant="error">{loadError}</Alert>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}

      {elected && elected.members.length > 0 && (
        <Alert variant="info">
          {elected.members.length} member{elected.members.length === 1 ? '' : 's'} elected in “{elected.electionTitle}” {elected.members.length === 1 ? 'is' : 'are'}{' '}
          added under Office bearers. Choose each one's position and save. To keep the outgoing committee on record, use “Start new term”
          first (without copying its office bearers).
        </Alert>
      )}

      {isNew && (
        <Alert variant="info">
          This Mahallu has no committee set up yet. Fill in the office bearers below and save to create it.
        </Alert>
      )}

      {termOver && (
        <Alert variant="warning">
          This committee's term ended on {formatDate(savedEnd, 'd MMM yyyy')}. When the new committee is chosen,
          use “Start new term” to record it. This committee will be kept under Previous committees.
        </Alert>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        <Card padding="lg">
          <h2 className="text-base font-semibold text-foreground">Current committee</h2>
          <p className="mb-4 mt-0.5 text-sm text-muted-foreground">Name and term of the committee serving now.</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Committee name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
            <Input
              label="Name in Malayalam"
              value={nameMl}
              onChange={(e) => setNameMl(e.target.value)}
              maxLength={200}
              className="font-malayalam"
            />
            <DatePicker label="Term starts" value={termStartDate} onChange={setTermStartDate} />
            <DatePicker label="Term ends" value={termEndDate} onChange={setTermEndDate} />
          </div>
        </Card>

        <Card padding="lg">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-foreground">Office bearers</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                President, Secretary and Treasurer can each be held by one member.
              </p>
            </div>
            <Button type="button" variant="outline" icon={<FiPlus />} onClick={() => setRows((r) => [...r, newRow()])}>
              Add office bearer
            </Button>
          </div>

          <OfficeBearerRows rows={rows} onChange={setRows} memberOptions={memberOptions} />
        </Card>

        <div className="flex justify-end">
          <Button type="submit" isLoading={saving} loadingText="Saving" icon={<FiSave />}>
            {isNew ? 'Create committee' : 'Save changes'}
          </Button>
        </div>
      </form>

      {!isNew && <PreviousCommittees memberOptions={memberOptions} refreshKey={historyKey} />}

      {saved && (
        <StartNewTermModal
          isOpen={showNewTerm}
          onClose={() => setShowNewTerm(false)}
          current={saved}
          onStarted={(committee) => {
            setShowNewTerm(false);
            applyCommittee(committee);
            setHistoryKey((key) => key + 1);
          }}
        />
      )}
    </div>
  );
}
