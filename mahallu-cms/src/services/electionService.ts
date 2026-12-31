import axios from 'axios';
import api, { API_BASE_URL, asList } from './api';

/* Mahallu committee elections: the admin pages, the member portal and the public voting link. */

export type ElectionStatus = 'draft' | 'published' | 'closed' | 'cancelled';
export type GenderRule = 'any' | 'male' | 'female';

export interface EligibilityRules {
  minAge?: number;
  maxAge?: number;
  gender?: GenderRule;
}

export interface Election {
  id: string;
  title: string;
  titleMl?: string;
  description?: string;
  slots: number;
  candidateRules: EligibilityRules;
  voterRules: EligibilityRules;
  endsAt: string;
  /** Effective status: an open election past its closing time reads `closed`. */
  status: ElectionStatus;
  storedStatus?: ElectionStatus;
  publicCode?: string;
  candidateCount?: number;
  voterCount?: number;
  votedCount?: number;
  publishedAt?: string;
  closedAt?: string;
  cancelledAt?: string;
  createdAt?: string;
}

export interface ElectionInput {
  title: string;
  titleMl?: string;
  description?: string;
  slots: number;
  endsAt: string;
  candidateRules: EligibilityRules;
  voterRules: EligibilityRules;
}

export interface EligibilityStats {
  members: number;
  candidates: number;
  voters: number;
  voterHeads: number;
  votersWithoutDob: number;
  /** Voters who can also be elected (they need `slots` candidates other than themselves). */
  votersWhoAreCandidates: number;
  candidatesAgeUnknown: number;
  votersAgeUnknown: number;
}

export interface BallotCandidate {
  id: string;
  name: string;
  nameMl?: string;
  memberCode?: string;
  familyId?: string;
  familyName?: string;
  familyCode?: string;
  gender?: string;
  age?: number;
}

export interface BallotFamily {
  id: string;
  name: string;
  code?: string;
}

export interface CandidateResult extends BallotCandidate {
  votes: number;
  percent: number;
  rank: number;
  isWinner: boolean;
  tied: boolean;
}

export interface ElectionResults {
  election: Election;
  stats: {
    voters: number;
    voted: number;
    pending: number;
    turnout: number;
    byChannel: { app: number; link: number };
    averageChoices: number;
    lastVoteAt?: string | null;
  };
  candidates: CandidateResult[];
  winners: CandidateResult[];
  tieAtCutoff: boolean;
}

export interface ElectionVoter {
  memberId: string;
  name: string;
  memberCode?: string;
  familyId?: string;
  familyName?: string;
  familyCode?: string;
  phone?: string;
  isFamilyHead: boolean;
  voted: boolean;
  votedAt?: string;
  channel?: 'app' | 'link';
  choices: Array<{ id: string; name: string; memberCode?: string }>;
}

export interface VoterPage {
  data: ElectionVoter[];
  counts: { all: number; voted: number; pending: number };
  families: Array<{ id: string; name?: string; code?: string }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/** The public link to share, built from this site's own address. */
export const voteLinkFor = (code?: string) => (code ? `${window.location.origin}/vote/${code}` : '');

export const electionService = {
  list: async () => {
    const response = await api.get<{ success: boolean; data: Election[] }>('/elections');
    return asList(response.data.data);
  },
  get: async (id: string) => (await api.get<{ success: boolean; data: Election }>(`/elections/${id}`)).data.data,
  create: async (input: ElectionInput) => (await api.post<{ success: boolean; data: Election }>('/elections', input)).data.data,
  update: async (id: string, input: Partial<ElectionInput>) =>
    (await api.put<{ success: boolean; data: Election }>(`/elections/${id}`, input)).data.data,
  remove: async (id: string) => {
    await api.delete(`/elections/${id}`);
  },
  preview: async (rules: { candidateRules: EligibilityRules; voterRules: EligibilityRules }) =>
    (await api.post<{ success: boolean; data: EligibilityStats }>('/elections/eligibility-preview', rules)).data.data,
  publish: async (id: string) => (await api.post<{ success: boolean; data: Election }>(`/elections/${id}/publish`)).data.data,
  close: async (id: string) => (await api.post<{ success: boolean; data: Election }>(`/elections/${id}/close`)).data.data,
  cancel: async (id: string) => (await api.post<{ success: boolean; data: Election }>(`/elections/${id}/cancel`)).data.data,
  results: async (id: string) => (await api.get<{ success: boolean; data: ElectionResults }>(`/elections/${id}/results`)).data.data,
  voters: async (
    id: string,
    params: { status?: 'all' | 'voted' | 'pending'; search?: string; familyId?: string; page?: number; limit?: number }
  ): Promise<VoterPage> => {
    const response = await api.get<{ success: boolean } & VoterPage>(`/elections/${id}/voters`, { params });
    return {
      data: asList(response.data.data),
      counts: response.data.counts,
      families: asList(response.data.families),
      pagination: response.data.pagination,
    };
  },
};

// ---------------------------------------------------------------------------
// Member portal (family heads)
// ---------------------------------------------------------------------------

export interface MyElection {
  id: string;
  title: string;
  titleMl?: string;
  description?: string;
  slots: number;
  endsAt: string;
  status: ElectionStatus;
  eligible: boolean;
  hasVoted: boolean;
  votedAt?: string;
  canVote: boolean;
  candidateCount?: number;
  publicCode?: string;
  voteUrl?: string;
}

export interface MyElectionDetail extends MyElection {
  myChoices: string[];
  candidates: BallotCandidate[];
  families: BallotFamily[];
}

export const memberElectionService = {
  list: async () => asList((await api.get<{ success: boolean; data: MyElection[] }>('/member-user/elections')).data.data),
  get: async (id: string) => (await api.get<{ success: boolean; data: MyElectionDetail }>(`/member-user/elections/${id}`)).data.data,
  vote: async (id: string, candidateIds: string[]) =>
    (await api.post<{ success: boolean; data: { votedAt: string; choices: string[] } }>(`/member-user/elections/${id}/vote`, { candidateIds })).data.data,
};

// ---------------------------------------------------------------------------
// Public voting link (no sign-in)
// ---------------------------------------------------------------------------

/**
 * Its own client: no admin token, no tenant header, and none of the main client's 401 handling (which signs
 * the browser out). The API never answers 401 on these routes anyway.
 */
const publicApi = axios.create({ baseURL: API_BASE_URL, headers: { 'Content-Type': 'application/json' } });

export interface PublicElection {
  title: string;
  titleMl?: string;
  description?: string;
  slots: number;
  endsAt: string;
  status: ElectionStatus;
  candidateCount?: number;
  mahalluName?: string;
}

export type VerifyResult =
  | { needsChoice: true; choices: Array<{ memberId: string; name: string }> }
  | { needsChoice?: false; ballotToken: string; expiresInSeconds: number; voter: { name: string; memberCode?: string } };

export interface PublicBallot {
  title: string;
  slots: number;
  endsAt: string;
  status: ElectionStatus;
  hasVoted: boolean;
  voter: { id: string; name: string; memberCode?: string };
  candidates: BallotCandidate[];
  families: BallotFamily[];
}

export const publicElectionService = {
  get: async (code: string) => (await publicApi.get<{ success: boolean; data: PublicElection }>(`/election-vote/${code}`)).data.data,
  verify: async (code: string, body: { familyId: string; phone: string; dateOfBirth: string; memberId?: string }) =>
    (await publicApi.post<{ success: boolean; data: VerifyResult }>(`/election-vote/${code}/verify`, body)).data.data,
  ballot: async (code: string, ballotToken: string) =>
    (await publicApi.post<{ success: boolean; data: PublicBallot }>(`/election-vote/${code}/ballot`, { ballotToken })).data.data,
  vote: async (code: string, ballotToken: string, candidateIds: string[]) =>
    (await publicApi.post<{ success: boolean; data: { votedAt: string } }>(`/election-vote/${code}/vote`, { ballotToken, candidateIds })).data.data,
};
