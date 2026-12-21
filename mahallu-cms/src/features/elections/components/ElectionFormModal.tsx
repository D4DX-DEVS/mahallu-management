import { useEffect, useState } from 'react';
import { FiUsers } from 'react-icons/fi';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import AppSelect from '@/components/ui/AppSelect';
import DateTimeInput from '@/components/ui/DateTimeInput';
import Alert from '@/components/ui/Alert';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import { useDebounce } from '@/hooks/useDebounce';
import {
  electionService,
  Election,
  ElectionInput,
  EligibilityRules,
  EligibilityStats,
  GenderRule,
} from '@/services/electionService';

interface ElectionFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The election to edit; none = a new draft. */
  election?: Election | null;
  onSaved: (election: Election) => void;
}

interface RuleFields {
  minAge: string;
  maxAge: string;
  gender: GenderRule;
}

const GENDER_OPTIONS = [
  { value: 'any', label: 'Anyone' },
  { value: 'male', label: 'Men only' },
  { value: 'female', label: 'Women only' },
];

const toFields = (rules: EligibilityRules = {}, fallbackMin = ''): RuleFields => ({
  minAge: rules.minAge != null ? String(rules.minAge) : fallbackMin,
  maxAge: rules.maxAge != null ? String(rules.maxAge) : '',
  gender: rules.gender || 'any',
});

const toRules = (f: RuleFields): EligibilityRules => ({
  gender: f.gender,
  ...(f.minAge.trim() !== '' ? { minAge: Number(f.minAge) } : {}),
  ...(f.maxAge.trim() !== '' ? { maxAge: Number(f.maxAge) } : {}),
});

/** 'YYYY-MM-DDTHH:mm' in the browser's time zone. */
const localDateTime = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const ruleError = (f: RuleFields, label: string): string | null => {
  for (const v of [f.minAge, f.maxAge]) {
    if (v.trim() === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 150) return `Please enter ${label} ages between 0 and 150.`;
  }
  if (f.minAge && f.maxAge && Number(f.maxAge) < Number(f.minAge)) return `The ${label} maximum age must be the same as or above the minimum.`;
  return null;
};

/**
 * Create or edit an election. A draft can change everything; once published only the title, description and
 * closing time can change (the rules and slots are what people are voting under).
 */
export default function ElectionFormModal({ isOpen, onClose, election, onSaved }: ElectionFormModalProps) {
  const isPublished = election?.status === 'published' || election?.storedStatus === 'published';
  const [title, setTitle] = useState('');
  const [titleMl, setTitleMl] = useState('');
  const [description, setDescription] = useState('');
  const [slots, setSlots] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [candidate, setCandidate] = useState<RuleFields>(toFields());
  const [voter, setVoter] = useState<RuleFields>(toFields({}, '18'));
  const [stats, setStats] = useState<EligibilityStats | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(election?.title ?? '');
    setTitleMl(election?.titleMl ?? '');
    setDescription(election?.description ?? '');
    setSlots(election ? String(election.slots) : '');
    const end = election?.endsAt ? new Date(election.endsAt) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    if (!election) end.setHours(18, 0, 0, 0);
    setEndsAt(localDateTime(end));
    setCandidate(toFields(election?.candidateRules));
    setVoter(election ? toFields(election.voterRules) : toFields({}, '18'));
    setStats(null);
  }, [isOpen, election]);

  // Live count of who can stand and vote under the rules.
  const rulesKey = useDebounce(JSON.stringify([candidate, voter]), 400);
  useEffect(() => {
    if (!isOpen || isPublished) return;
    const [c, v] = JSON.parse(rulesKey) as [RuleFields, RuleFields];
    if (ruleError(c, 'candidate') || ruleError(v, 'voter')) return;
    let cancelled = false;
    setPreviewing(true);
    electionService
      .preview({ candidateRules: toRules(c), voterRules: toRules(v) })
      .then((s) => !cancelled && setStats(s))
      .catch(() => !cancelled && setStats(null))
      .finally(() => !cancelled && setPreviewing(false));
    return () => {
      cancelled = true;
    };
  }, [rulesKey, isOpen, isPublished]);

  const slotsNumber = Number(slots);
  const tooFewCandidates = stats && Number.isInteger(slotsNumber) && slotsNumber > 0 && stats.candidates < slotsNumber;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (title.trim().length < 2) return toast.error('Please enter a title for the election.');
    if (!Number.isInteger(slotsNumber) || slotsNumber < 1 || slotsNumber > 100) return toast.error('Please enter how many members are to be elected (1 to 100).');
    const end = new Date(endsAt);
    if (!endsAt || Number.isNaN(end.getTime())) return toast.error('Please choose when voting closes.');
    if (end.getTime() <= Date.now()) return toast.error('Voting must close at a time in the future.');
    const err = ruleError(candidate, 'candidate') || ruleError(voter, 'voter');
    if (err) return toast.error(err);

    const input: ElectionInput = {
      title: title.trim(),
      titleMl: titleMl.trim(),
      description: description.trim(),
      slots: slotsNumber,
      endsAt: end.toISOString(),
      candidateRules: toRules(candidate),
      voterRules: toRules(voter),
    };
    try {
      setSaving(true);
      const saved = election
        ? await electionService.update(
            election.id,
            isPublished ? { title: input.title, titleMl: input.titleMl, description: input.description, endsAt: input.endsAt } : input
          )
        : await electionService.create(input);
      toast.success(election ? 'Election updated' : 'Election saved as a draft');
      onSaved(saved);
    } catch (e) {
      toast.error(errorMessage(e, { action: 'save the election' }));
    } finally {
      setSaving(false);
    }
  };

  const ruleBlock = (label: string, fields: RuleFields, set: (f: RuleFields) => void, help: string) => (
    <fieldset className="rounded-lg border border-border p-3" disabled={isPublished}>
      <legend className="px-1 text-sm font-semibold text-foreground">{label}</legend>
      <p className="mb-2 text-xs text-muted-foreground">{help}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Input label="Minimum age" type="number" min={0} max={150} value={fields.minAge} onChange={(e) => set({ ...fields, minAge: e.target.value })} placeholder="No minimum" />
        <Input label="Maximum age" type="number" min={0} max={150} value={fields.maxAge} onChange={(e) => set({ ...fields, maxAge: e.target.value })} placeholder="No maximum" />
        <AppSelect label="Who" value={fields.gender} onChange={(g) => set({ ...fields, gender: g as GenderRule })} options={GENDER_OPTIONS} disabled={isPublished} />
      </div>
    </fieldset>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      disableBackdropClose
      title={election ? 'Edit election' : 'New election'}
      description="There are no nominations: every member who meets the candidate rules is on the ballot."
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="election-form" isLoading={saving} loadingText="Saving">
            {election ? 'Save changes' : 'Save draft'}
          </Button>
        </div>
      }
    >
      <form id="election-form" onSubmit={submit} className="space-y-4">
        {isPublished && (
          <Alert variant="info">Voting is open, so the slots and rules are fixed. You can change the title, description and closing time.</Alert>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Mahallu committee election 2027" />
          <Input label="Title in Malayalam" value={titleMl} onChange={(e) => setTitleMl(e.target.value)} maxLength={200} className="font-malayalam" />
          <Input
            label="Members to elect (slots)"
            type="number"
            required
            min={1}
            max={100}
            value={slots}
            onChange={(e) => setSlots(e.target.value)}
            disabled={isPublished}
            helperText="Each voter can choose up to this many members."
          />
          <DateTimeInput label="Voting closes" required value={endsAt} onValueChange={setEndsAt} clearable={false} />
        </div>
        <div>
          <label htmlFor="election-description" className="mb-1 block text-sm font-medium text-foreground">
            Description
          </label>
          <textarea
            id="election-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            rows={3}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder="Shown to voters above the ballot"
          />
        </div>

        {ruleBlock('Who can be elected (candidates)', candidate, setCandidate, 'Every active member who meets these rules is on the ballot.')}
        {ruleBlock('Who can vote', voter, setVoter, 'Family heads vote in the app; other members vote with the public link.')}

        {!isPublished && (
          <div className="rounded-lg bg-muted/50 p-3 text-sm">
            <p className="mb-1 flex items-center gap-2 font-medium text-foreground">
              <FiUsers className="h-4 w-4" /> Who this includes {previewing && <span className="text-xs text-muted-foreground">(counting…)</span>}
            </p>
            {stats ? (
              <ul className="grid grid-cols-1 gap-x-6 gap-y-0.5 text-muted-foreground sm:grid-cols-2">
                <li>
                  <span className="font-semibold text-foreground">{stats.candidates}</span> of {stats.members} members can be elected
                </li>
                <li>
                  <span className="font-semibold text-foreground">{stats.voters}</span> can vote ({stats.voterHeads} family heads in the app)
                </li>
                {stats.votersWithoutDob > 0 && (
                  <li className="text-warning sm:col-span-2">
                    {stats.votersWithoutDob} voter{stats.votersWithoutDob === 1 ? ' has' : 's have'} no date of birth on record and can't use the public link
                    until it is added.
                  </li>
                )}
                {stats.candidatesAgeUnknown + stats.votersAgeUnknown > 0 && (
                  <li className="sm:col-span-2">
                    Members with no date of birth or age are left out of an age rule ({stats.candidatesAgeUnknown} candidates, {stats.votersAgeUnknown} voters).
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-muted-foreground">Enter the rules to see how many members they include.</p>
            )}
            {tooFewCandidates && (
              <p className="mt-2 text-destructive">
                Only {stats!.candidates} members can be elected, but there are {slotsNumber} slots. Lower the slots or widen the candidate rules before publishing.
              </p>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
