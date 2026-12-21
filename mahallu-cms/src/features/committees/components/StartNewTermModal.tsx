import { useEffect, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import DatePicker from '@/components/ui/DatePicker';
import Checkbox from '@/components/ui/Checkbox';
import { committeeService } from '@/services/committeeService';
import { Committee } from '@/types';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import { formatDate } from '@/utils/format';

const ymd = (date: Date) => format(date, 'yyyy-MM-dd');
const shift = (value: string, days: number) => ymd(addDays(parseISO(value), days));

/** The outgoing term ends on its own end date when that is not after the new start, else the day before. */
const defaultPreviousEnd = (currentEnd: string, newStart: string) =>
  currentEnd && newStart && currentEnd <= newStart ? currentEnd : newStart ? shift(newStart, -1) : '';

interface StartNewTermModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The current committee, as saved. */
  current: Committee;
  onStarted: (committee: Committee) => void;
}

/**
 * Moves the current Mahallu committee to the previous committees (with its
 * office bearers and meetings) and starts a new term.
 */
export default function StartNewTermModal({ isOpen, onClose, current, onStarted }: StartNewTermModalProps) {
  const currentStart = current.termStartDate?.slice(0, 10) ?? '';
  const currentEnd = current.termEndDate?.slice(0, 10) ?? '';

  const [name, setName] = useState('');
  const [nameMl, setNameMl] = useState('');
  const [termStartDate, setTermStartDate] = useState('');
  const [termEndDate, setTermEndDate] = useState('');
  const [previousEnd, setPreviousEnd] = useState('');
  const [previousEndTouched, setPreviousEndTouched] = useState(false);
  const [copyBearers, setCopyBearers] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const start = currentEnd ? shift(currentEnd, 1) : ymd(new Date());
    setName(current.name || 'Mahallu Committee');
    setNameMl(current.nameMl || '');
    setTermStartDate(start);
    setTermEndDate('');
    setPreviousEnd(defaultPreviousEnd(currentEnd, start));
    setPreviousEndTouched(false);
    setCopyBearers(true);
  }, [isOpen, current, currentEnd]);

  const changeStart = (value: string) => {
    setTermStartDate(value);
    if (!previousEndTouched) setPreviousEnd(defaultPreviousEnd(currentEnd, value));
  };

  const bearerCount = current.officeBearers?.length ?? 0;
  const currentTerm =
    currentStart || currentEnd
      ? ` (${currentStart ? formatDate(currentStart) : '…'} – ${currentEnd ? formatDate(currentEnd) : 'no end date'})`
      : '';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!termStartDate) {
      toast.error('Please choose the date the new term starts.');
      return;
    }
    if (termEndDate && termEndDate < termStartDate) {
      toast.error('The new term must end after it starts.');
      return;
    }
    if (termEndDate && termEndDate < format(new Date(), 'yyyy-MM-dd')) {
      toast.error("The new term's end date has already passed. Choose today or a later date.");
      return;
    }
    if (previousEnd && previousEnd > termStartDate) {
      toast.error("The previous committee's term must end on or before the day the new term starts.");
      return;
    }
    if (previousEnd && currentStart && previousEnd < currentStart) {
      toast.error("The previous committee's term can't end before it started.");
      return;
    }
    try {
      setSaving(true);
      const started = await committeeService.startNewMahalluTerm({
        name: name.trim() || 'Mahallu Committee',
        nameMl: nameMl.trim(),
        termStartDate,
        termEndDate: termEndDate || undefined,
        previousTermEndDate: previousEnd || undefined,
        copyOfficeBearers: copyBearers,
      });
      toast.success('New committee term started');
      onStarted(started);
    } catch (err) {
      toast.error(errorMessage(err, { action: 'start the new committee term' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={saving ? () => {} : onClose}
      disableBackdropClose
      size="lg"
      title="Start a new committee term"
      description={`${current.name || 'The current committee'}${currentTerm} will move to Previous committees, with its office bearers and meetings.`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="start-new-term" isLoading={saving} loadingText="Starting">
            Start new term
          </Button>
        </>
      }
    >
      <form id="start-new-term" onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="New committee name"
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
          <DatePicker label="New term starts" required value={termStartDate} onChange={changeStart} />
          <DatePicker
            label="New term ends"
            value={termEndDate}
            onChange={setTermEndDate}
            minDate={termStartDate ? parseISO(termStartDate) : undefined}
          />
        </div>

        <div className="rounded-lg border border-border bg-subtle/40 p-4">
          <DatePicker
            label="Previous committee's term ended on"
            helperText="Saved on the previous committee's record."
            value={previousEnd}
            onChange={(value) => {
              setPreviousEnd(value);
              setPreviousEndTouched(true);
            }}
            minDate={currentStart ? parseISO(currentStart) : undefined}
            maxDate={termStartDate ? parseISO(termStartDate) : undefined}
          />
        </div>

        <Checkbox
          label={
            bearerCount
              ? `Copy the ${bearerCount} current office bearer${bearerCount === 1 ? '' : 's'} to the new term`
              : 'Copy the current office bearers to the new term'
          }
          helperText="Useful when people are re-elected. You can change them after starting the term."
          checked={copyBearers}
          disabled={bearerCount === 0}
          onChange={(e) => setCopyBearers(e.target.checked)}
        />
      </form>
    </Modal>
  );
}
