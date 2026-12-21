import type { EligibilityRules, EligibilityStats, ElectionStatus } from '@/services/electionService';
import type { BadgeProps } from '@/components/ui/Badge';

/* Shared copy for the election pages. */

export const STATUS_LABEL: Record<ElectionStatus, string> = {
  draft: 'Draft',
  published: 'Voting open',
  closed: 'Voting closed',
  cancelled: 'Cancelled',
};

export const STATUS_VARIANT: Record<ElectionStatus, BadgeProps['variant']> = {
  draft: 'neutral',
  published: 'success',
  closed: 'info',
  cancelled: 'danger',
};

/** "Men aged 25 to 70", "Anyone aged 18 and over", "Anyone". */
export function rulesText(rules: EligibilityRules = {}): string {
  const who = rules.gender === 'male' ? 'Men' : rules.gender === 'female' ? 'Women' : 'Anyone';
  const { minAge, maxAge } = rules;
  if (minAge != null && maxAge != null) return `${who} aged ${minAge} to ${maxAge}`;
  if (minAge != null) return `${who} aged ${minAge} and over`;
  if (maxAge != null) return `${who} aged up to ${maxAge}`;
  return who === 'Anyone' ? 'Every member' : who;
}

/** "2 days 4 hours left", "3 hours left", "Closed". */
export function timeLeft(endsAt: string, now = Date.now()): string {
  const ms = new Date(endsAt).getTime() - now;
  if (ms <= 0) return 'Closed';
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days} day${days === 1 ? '' : 's'}${hours ? ` ${hours} hour${hours === 1 ? '' : 's'}` : ''} left`;
  if (hours > 0) return `${hours} hour${hours === 1 ? '' : 's'} left`;
  return `${Math.max(minutes, 1)} minute${minutes === 1 ? '' : 's'} left`;
}

export const formatWhen = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '—';

/**
 * Why an election can't be published with these counts, or null. Every voter fills all the slots and never
 * chooses themselves, so when voters can also stand there must be at least one candidate more than slots.
 * Mirrors the API's publish check.
 */
export function tooFewCandidates(slots: number, stats: Pick<EligibilityStats, 'candidates' | 'votersWhoAreCandidates'>): string | null {
  if (!Number.isInteger(slots) || slots < 1) return null;
  if (stats.candidates < slots) {
    return `Only ${stats.candidates} member${stats.candidates === 1 ? '' : 's'} can be elected, but there are ${slots} slots.`;
  }
  const needed = slots + (stats.votersWhoAreCandidates > 0 ? 1 : 0);
  if (stats.candidates < needed) {
    return `Voters choose ${slots} member${slots === 1 ? '' : 's'} other than themselves, so at least ${needed} members must be able to stand; only ${stats.candidates} can.`;
  }
  return null;
}
