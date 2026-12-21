import { useEffect, useState } from 'react';
import { parseISO } from 'date-fns';
import { FiPlus } from 'react-icons/fi';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import DatePicker from '@/components/ui/DatePicker';
import { SearchableSelectOption } from '@/components/ui/SearchableSelect';
import { committeeService } from '@/services/committeeService';
import { Committee } from '@/types';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import OfficeBearerRows from './OfficeBearerRows';
import { BearerRow, newRow, prepareRows, rowsFromBearers } from './officeBearers';

interface PastCommitteeModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The past term to edit, or null to add an older committee by hand. */
  term: Committee | null;
  memberOptions: SearchableSelectOption[];
  onSaved: () => void;
}

/** Add an older Mahallu committee by hand, or correct a past term. */
export default function PastCommitteeModal({
  isOpen,
  onClose,
  term,
  memberOptions,
  onSaved,
}: PastCommitteeModalProps) {
  const [name, setName] = useState('');
  const [nameMl, setNameMl] = useState('');
  const [termStartDate, setTermStartDate] = useState('');
  const [termEndDate, setTermEndDate] = useState('');
  const [rows, setRows] = useState<BearerRow[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(term?.name || 'Mahallu Committee');
    setNameMl(term?.nameMl || '');
    setTermStartDate(term?.termStartDate?.slice(0, 10) ?? '');
    setTermEndDate(term?.termEndDate?.slice(0, 10) ?? '');
    setRows(
      term
        ? rowsFromBearers(term.officeBearers)
        : [newRow('President'), newRow('Secretary'), newRow('Treasurer')]
    );
  }, [isOpen, term]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!termStartDate || !termEndDate) {
      toast.error('Please enter when the term started and ended.');
      return;
    }
    if (termEndDate < termStartDate) {
      toast.error('The term end date must be after the start date.');
      return;
    }
    const prepared = prepareRows(rows);
    if ('error' in prepared) {
      toast.error(prepared.error);
      return;
    }
    try {
      setSaving(true);
      await committeeService.savePastMahallu(term?.id ?? null, {
        name: name.trim() || 'Mahallu Committee',
        nameMl: nameMl.trim(),
        termStartDate,
        termEndDate,
        officeBearers: prepared.bearers,
      });
      toast.success(term ? 'Previous committee saved' : 'Previous committee added');
      onSaved();
    } catch (err) {
      toast.error(
        errorMessage(err, { action: term ? 'save the previous committee' : 'add the previous committee' })
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={saving ? () => {} : onClose}
      disableBackdropClose
      size="xl"
      title={term ? 'Edit previous committee' : 'Add a previous committee'}
      description={
        term
          ? 'Correct the details of this earlier term.'
          : 'Record a committee from before, for example one from before this Mahallu used ZAAD.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="past-committee" isLoading={saving} loadingText="Saving">
            {term ? 'Save changes' : 'Add committee'}
          </Button>
        </>
      }
    >
      <form id="past-committee" onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Committee name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
          />
          <Input
            label="Name in Malayalam"
            value={nameMl}
            onChange={(e) => setNameMl(e.target.value)}
            maxLength={200}
            className="font-malayalam"
          />
          <DatePicker
            label="Term started"
            required
            value={termStartDate}
            onChange={setTermStartDate}
            captionLayout="dropdown"
            startMonth={new Date(1950, 0)}
            endMonth={new Date()}
          />
          <DatePicker
            label="Term ended"
            required
            value={termEndDate}
            onChange={setTermEndDate}
            minDate={termStartDate ? parseISO(termStartDate) : undefined}
            captionLayout="dropdown"
            startMonth={new Date(1950, 0)}
            endMonth={new Date(new Date().getFullYear() + 5, 11)}
          />
        </div>

        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-foreground">Office bearers</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<FiPlus />}
              onClick={() => setRows((r) => [...r, newRow()])}
            >
              Add office bearer
            </Button>
          </div>
          <OfficeBearerRows rows={rows} onChange={setRows} memberOptions={memberOptions} allowTypedName />
        </div>
      </form>
    </Modal>
  );
}
