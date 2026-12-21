import type { EligibilityRules, ElectionStatus } from '@/services/electionService';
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
