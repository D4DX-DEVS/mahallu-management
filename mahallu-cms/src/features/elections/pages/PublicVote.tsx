import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FiAlertCircle, FiCheckCircle } from 'react-icons/fi';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import DateInput from '@/components/ui/DateInput';
import Alert from '@/components/ui/Alert';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { ICON_PATH, BRAND_NAME } from '@/constants/theme';
import { publicElectionService, PublicBallot, PublicElection } from '@/services/electionService';
import { safeApiMessage } from '@/utils/errors';
import { toTitleCase } from '@/utils/format';
import Ballot from '../components/Ballot';
import { formatWhen, timeLeft } from '../electionUtils';

type Step = 'verify' | 'choose' | 'ballot' | 'done';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * The public voting link (/vote/:code) for members without a login: they prove who they are with their Family
 * ID, a family mobile number and their date of birth, then vote once. Uses its own API client (no sign-in).
 */
export default function PublicVote() {
  const { code = '' } = useParams();
  const [election, setElection] = useState<PublicElection | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('verify');
  const [familyId, setFamilyId] = useState('');
  const [phone, setPhone] = useState('');
  const [dob, setDob] = useState('');
  const [choices, setChoices] = useState<Array<{ memberId: string; name: string }>>([]);
  const [token, setToken] = useState('');
  const [ballot, setBallot] = useState<PublicBallot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    publicElectionService
      .get(code)
      .then(setElection)
      .catch((err) => setLoadError(safeApiMessage(err, 'This voting link is not valid. Please check it with your Mahallu.')));
  }, [code]);

  const verify = async (memberId?: string) => {
    setError(null);
    if (!familyId.trim() || phone.replace(/\D/g, '').length < 10 || !dob) {
      setError('Please enter your Family ID, a 10-digit mobile number and your date of birth.');
      return;
    }
    try {
      setBusy(true);
      const result = await publicElectionService.verify(code, { familyId: familyId.trim(), phone, dateOfBirth: dob, memberId });
      if ('choices' in result) {
        setChoices(result.choices);
        setStep('choose');
        return;
      }
      setToken(result.ballotToken);
      setBallot(await publicElectionService.ballot(code, result.ballotToken));
      setStep('ballot');
    } catch (err) {
      setError(safeApiMessage(err, "We couldn't check your details right now. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const vote = async (candidateIds: string[]) => {
    setError(null);
    try {
      await publicElectionService.vote(code, token, candidateIds);
      setStep('done');
      window.scrollTo({ top: 0 });
    } catch (err) {
      const expired = (err as { response?: { data?: { expired?: boolean } } })?.response?.data?.expired;
      setError(safeApiMessage(err, "We couldn't record your vote. Please try again."));
      if (expired) {
        setStep('verify');
        setBallot(null);
        setToken('');
      }
      window.scrollTo({ top: 0 });
      throw err;
    }
  };

  const header = (
    <div className="mb-6 text-center">
      <img src={ICON_PATH} alt="" aria-hidden="true" className="mx-auto mb-3 h-12 w-12" />
      <p className="text-sm text-muted-foreground">{election?.mahalluName || BRAND_NAME}</p>
      {election && <h1 className="mt-1 text-2xl font-semibold text-foreground">{election.title}</h1>}
      {election?.titleMl && <p className="font-malayalam text-muted-foreground">{election.titleMl}</p>}
    </div>
  );

  if (!election && !loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingSpinner />
      </div>
    );
  }

  const open = election?.status === 'published';

  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className={`mx-auto ${step === 'ballot' ? 'max-w-3xl' : 'max-w-md'}`}>
        {header}

        {loadError ? (
          <Card padding="lg" className="text-center">
            <FiAlertCircle className="mx-auto mb-3 h-8 w-8 text-destructive" />
            <p className="text-sm text-foreground">{loadError}</p>
          </Card>
        ) : !open && step !== 'done' ? (
          <Card padding="lg" className="text-center">
            <FiAlertCircle className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-foreground">
              {election!.status === 'cancelled' ? 'This election was cancelled.' : `Voting closed on ${formatWhen(election!.endsAt)}.`}
            </p>
          </Card>
        ) : step === 'done' ? (
          <Card padding="lg" className="text-center">
            <FiCheckCircle className="mx-auto mb-3 h-10 w-10 text-success" />
            <h2 className="text-lg font-semibold text-foreground">Thank you. Your vote has been recorded.</h2>
            <p className="mt-1 text-sm text-muted-foreground">You can close this page.</p>
          </Card>
        ) : (
          <>
            {error && (
              <Alert variant="error" className="mb-4">
                {error}
              </Alert>
            )}

            {step === 'verify' && (
              <Card padding="lg">
                <p className="mb-1 text-sm text-foreground">
                  Choose <strong>{election!.slots}</strong> member{election!.slots === 1 ? '' : 's'} for the Mahallu committee.
                </p>
                <p className="mb-4 text-xs text-muted-foreground">
                  {timeLeft(election!.endsAt)} · closes {formatWhen(election!.endsAt)}
                </p>
                {election!.description && <p className="mb-4 whitespace-pre-line text-sm text-muted-foreground">{election!.description}</p>}
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    verify();
                  }}
                >
                  <Input label="Family ID" required value={familyId} onChange={(e) => setFamilyId(e.target.value)} autoComplete="off" placeholder="As on your family card" />
                  <Input
                    label="Mobile number"
                    required
                    type="tel"
                    inputMode="numeric"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    helperText="Your own number or your family's number registered with the Mahallu."
                  />
                  <DateInput label="Your date of birth" required value={dob} onValueChange={setDob} max={today()} />
                  <Button type="submit" className="w-full" isLoading={busy} loadingText="Checking">
                    Continue
                  </Button>
                </form>
                <p className="mt-4 text-xs text-muted-foreground">
                  Your details are only used to check that you are on the voter list. Each member can vote once.
                </p>
              </Card>
            )}

            {step === 'choose' && (
              <Card padding="lg">
                <p className="mb-3 text-sm text-foreground">Two members of your family share this date of birth. Who are you?</p>
                <div className="space-y-2">
                  {choices.map((c) => (
                    <Button key={c.memberId} variant="outline" className="w-full" disabled={busy} onClick={() => verify(c.memberId)}>
                      {toTitleCase(c.name)}
                    </Button>
                  ))}
                </div>
              </Card>
            )}

            {step === 'ballot' && ballot && (
              <Card padding="lg">
                <p className="mb-4 text-sm text-foreground">
                  Voting as <strong>{toTitleCase(ballot.voter.name)}</strong>. Choose {ballot.slots} member{ballot.slots === 1 ? '' : 's'}, one for every place.
                  You can't choose yourself.
                </p>
                <Ballot candidates={ballot.candidates} families={ballot.families} slots={ballot.slots} onSubmit={vote} />
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
