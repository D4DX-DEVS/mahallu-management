import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Alert from '@/components/ui/Alert';
import { ROUTES } from '@/constants/routes';
import { toTitleCase } from '@/utils/format';
import type { CandidateResult } from '@/services/electionService';

/** What the Mahallu committee page receives (router state) to add the elected members. */
export interface ElectedHandoff {
  electionTitle: string;
  members: Array<{ id: string; name: string }>;
}

interface AddToCommitteeModalProps {
  isOpen: boolean;
  onClose: () => void;
  electionTitle: string;
  slots: number;
  candidates: CandidateResult[];
  tieAtCutoff: boolean;
}

/**
 * Picks the elected members to add to the Mahallu committee (the winners are ticked; on a tie at the last place
 * the admin chooses), then opens the Mahallu committee page, where each one's position is chosen.
 */
export default function AddToCommitteeModal({ isOpen, onClose, electionTitle, slots, candidates, tieAtCutoff }: AddToCommitteeModalProps) {
  const navigate = useNavigate();
  // The top places plus anyone tied with the last one.
  const shortlist = useMemo(() => {
    const top = candidates.filter((c) => c.votes > 0);
    const cutoff = top[slots - 1]?.votes;
    return top.filter((c, i) => i < slots || (cutoff != null && c.votes === cutoff));
  }, [candidates, slots]);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) setPicked(candidates.filter((c) => c.isWinner).map((c) => c.id));
  }, [isOpen, candidates]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const go = () => {
    const state: { elected: ElectedHandoff } = {
      elected: {
        electionTitle,
        members: shortlist.filter((c) => picked.includes(c.id)).map((c) => ({ id: c.id, name: c.name })),
      },
    };
    navigate(ROUTES.COMMITTEES.MAHALLU, { state });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add the elected members to the Mahallu committee"
      description="On the committee page you choose each member's position (President, Secretary, …) and save."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={go} disabled={picked.length === 0}>
            Continue with {picked.length}
          </Button>
        </div>
      }
    >
      {tieAtCutoff && (
        <Alert variant="warning" className="mb-3">
          Members marked “tied” share the votes of the last place. Choose who joins the committee.
        </Alert>
      )}
      {shortlist.length === 0 ? (
        <p className="text-sm text-muted-foreground">No member has any votes yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {shortlist.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                <input type="checkbox" className="h-4 w-4" aria-label={`Add ${c.name}`} checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="w-8 text-sm font-semibold text-muted-foreground">#{c.rank}</span>
                <span className="flex-1 text-sm text-foreground">
                  {toTitleCase(c.name)}
                  {c.tied && <span className="ml-2 text-xs font-medium text-warning">tied</span>}
                </span>
                <span className="text-sm font-medium text-foreground">
                  {c.votes} vote{c.votes === 1 ? '' : 's'}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
