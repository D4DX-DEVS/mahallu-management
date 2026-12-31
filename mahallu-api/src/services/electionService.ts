import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Election, ElectionVote, EligibilityRules, IElection } from '../models/Election';
import Member from '../models/Member';
import Family from '../models/Family';
import { calculateAge } from '../utils/age';
import { isDuplicateKeyError } from '../utils/idCounter';
import { UserFacingError } from '../utils/userMessages';

/*
 * Election rules shared by the admin pages, the member app and the public voting link.
 * See models/Election.ts for what an election is.
 */

const MEMBER_FIELDS = 'name nameMl mahallId familyId familyName gender age dateOfBirth isFamilyHead phone status isDead';

export interface MemberLite {
  _id: mongoose.Types.ObjectId;
  name: string;
  nameMl?: string;
  mahallId?: string;
  familyId?: mongoose.Types.ObjectId;
  familyName?: string;
  gender?: string;
  age?: number;
  dateOfBirth?: Date;
  isFamilyHead?: boolean;
  phone?: string;
}

/** Age on `asOf`: from the date of birth when known, else the stored age (members recorded with an age only). */
export const ageOf = (member: { dateOfBirth?: Date | string; age?: number }, asOf: Date = new Date()): number | undefined => {
  const fromDob = member.dateOfBirth ? calculateAge(member.dateOfBirth, asOf) : undefined;
  if (fromDob !== undefined) return fromDob;
  return typeof member.age === 'number' && member.age >= 0 ? member.age : undefined;
};

const hasAgeRule = (rules: EligibilityRules) => typeof rules.minAge === 'number' || typeof rules.maxAge === 'number';

/** Why a member does not meet the rules, or null when they do. */
export const ruleMiss = (
  member: { gender?: string; dateOfBirth?: Date | string; age?: number },
  rules: EligibilityRules = {},
  asOf: Date = new Date()
): 'gender' | 'age_unknown' | 'too_young' | 'too_old' | null => {
  if (rules.gender && rules.gender !== 'any' && member.gender !== rules.gender) return 'gender';
  if (hasAgeRule(rules)) {
    const age = ageOf(member, asOf);
    if (age === undefined) return 'age_unknown';
    if (typeof rules.minAge === 'number' && age < rules.minAge) return 'too_young';
    if (typeof rules.maxAge === 'number' && age > rules.maxAge) return 'too_old';
  }
  return null;
};

/**
 * Members who may take part at all: active, alive, and not in a family the admin turned down. The rules
 * (age, gender) are applied on top by computeEligibility.
 */
export const participatingMembers = async (tenantId: string | mongoose.Types.ObjectId): Promise<MemberLite[]> => {
  const [members, rejectedFamilies] = await Promise.all([
    Member.find({ tenantId, status: 'active', isDead: { $ne: true } }).select(MEMBER_FIELDS).lean(),
    Family.find({ tenantId, status: 'unapproved' }).select('_id').lean(),
  ]);
  const rejected = new Set(rejectedFamilies.map((f: any) => String(f._id)));
  return (members as any[]).filter((m) => !m.familyId || !rejected.has(String(m.familyId)));
};

export interface EligibilityResult {
  candidates: MemberLite[];
  voters: MemberLite[];
  stats: {
    members: number;
    candidates: number;
    voters: number;
    /** Voters who are family heads (they vote in the member app). */
    voterHeads: number;
    /** Voters with no date of birth on record: they cannot prove who they are on the public link. */
    votersWithoutDob: number;
    /** Voters who can also be elected: they can't vote for themselves, so they need `slots` other candidates. */
    votersWhoAreCandidates: number;
    /** Members left out only because their age is not known (no date of birth and no age). */
    candidatesAgeUnknown: number;
    votersAgeUnknown: number;
  };
}

export const computeEligibility = async (
  tenantId: string | mongoose.Types.ObjectId,
  candidateRules: EligibilityRules,
  voterRules: EligibilityRules,
  asOf: Date = new Date()
): Promise<EligibilityResult> => {
  const members = await participatingMembers(tenantId);
  const candidates: MemberLite[] = [];
  const voters: MemberLite[] = [];
  let candidatesAgeUnknown = 0;
  let votersAgeUnknown = 0;
  for (const m of members) {
    const c = ruleMiss(m, candidateRules, asOf);
    if (c === null) candidates.push(m);
    else if (c === 'age_unknown') candidatesAgeUnknown++;
    const v = ruleMiss(m, voterRules, asOf);
    if (v === null) voters.push(m);
    else if (v === 'age_unknown') votersAgeUnknown++;
  }
  const candidateIds = new Set(candidates.map((m) => String(m._id)));
  return {
    candidates,
    voters,
    stats: {
      members: members.length,
      candidates: candidates.length,
      voters: voters.length,
      voterHeads: voters.filter((m) => m.isFamilyHead === true).length,
      votersWithoutDob: voters.filter((m) => !m.dateOfBirth).length,
      votersWhoAreCandidates: voters.filter((m) => candidateIds.has(String(m._id))).length,
      candidatesAgeUnknown,
      votersAgeUnknown,
    },
  };
};

/**
 * The fewest candidates an election with `slots` places can be published with. Every ballot fills all the
 * places and nobody votes for themselves, so a voter who can also be elected needs `slots` other candidates.
 */
export const minCandidates = (slots: number, votersWhoAreCandidates: number) => slots + (votersWhoAreCandidates > 0 ? 1 : 0);

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** A published election whose due date has passed is closed, even before anyone presses Close. */
export const effectiveStatus = (election: Pick<IElection, 'status' | 'endsAt'>, now: Date = new Date()): IElection['status'] =>
  election.status === 'published' && new Date(election.endsAt).getTime() <= now.getTime() ? 'closed' : election.status;

export const isOpen = (election: Pick<IElection, 'status' | 'endsAt'>, now: Date = new Date()) =>
  effectiveStatus(election, now) === 'published';

/** Random link code: 10 characters from an alphabet without look-alikes (0/o, 1/l/i). */
export const newPublicCode = (): string => {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
};

// ---------------------------------------------------------------------------
// Ballot
// ---------------------------------------------------------------------------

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

/** Every candidate of a published election, sorted by name, with the families for the filter. */
export const ballotOf = async (
  election: { tenantId: mongoose.Types.ObjectId; candidateIds?: mongoose.Types.ObjectId[]; publishedAt?: Date }
): Promise<{ candidates: BallotCandidate[]; families: Array<{ id: string; name: string; code?: string }> }> => {
  const ids = election.candidateIds || [];
  if (ids.length === 0) return { candidates: [], families: [] };
  const members = (await Member.find({ _id: { $in: ids }, tenantId: election.tenantId }).select(MEMBER_FIELDS).lean()) as any[];
  const familyIds = [...new Set(members.map((m) => (m.familyId ? String(m.familyId) : '')).filter(Boolean))];
  const families = (await Family.find({ _id: { $in: familyIds }, tenantId: election.tenantId }).select('houseName mahallId').lean()) as any[];
  const familyById = new Map(families.map((f) => [String(f._id), f]));
  const asOf = election.publishedAt ? new Date(election.publishedAt) : new Date();

  const candidates: BallotCandidate[] = members
    .map((m) => {
      const fam = m.familyId ? familyById.get(String(m.familyId)) : undefined;
      return {
        id: String(m._id),
        name: m.name,
        nameMl: m.nameMl,
        memberCode: m.mahallId,
        familyId: m.familyId ? String(m.familyId) : undefined,
        familyName: fam?.houseName || m.familyName,
        familyCode: fam?.mahallId,
        gender: m.gender,
        age: ageOf(m, asOf),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  return {
    candidates,
    families: families
      .map((f) => ({ id: String(f._id), name: f.houseName, code: f.mahallId }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
  };
};

/**
 * How many members a voter must choose: every place, unless fewer candidates than places are left once the
 * voter is taken out (only possible for an election published before that was checked).
 */
export const choicesRequired = (election: { slots: number; candidateIds?: mongoose.Types.ObjectId[] }, voterId: unknown) =>
  Math.min(election.slots, (election.candidateIds || []).filter((id) => String(id) !== String(voterId)).length);

/**
 * The cleaned selection, or a UserFacingError (400): exactly `choicesRequired` distinct candidates of THIS
 * election, never the voter themselves.
 */
export const parseSelection = (
  election: { slots: number; candidateIds?: mongoose.Types.ObjectId[] },
  raw: unknown,
  voterId: unknown
): mongoose.Types.ObjectId[] => {
  if (!Array.isArray(raw)) throw new UserFacingError('Please choose the members you are voting for.', 400);
  const unique = [...new Set(raw.map((v) => String(v ?? '').trim()))];
  if (unique.length !== raw.length) throw new UserFacingError('The same member was chosen twice. Please check your choices.', 400);
  if (!unique.every((id) => mongoose.Types.ObjectId.isValid(id) && /^[a-f0-9]{24}$/i.test(id))) {
    throw new UserFacingError('Please choose members from the list.', 400);
  }
  const allowed = new Set((election.candidateIds || []).map(String));
  if (!unique.every((id) => allowed.has(id))) {
    throw new UserFacingError('One of the chosen members cannot be elected in this election. Please refresh and choose again.', 400);
  }
  if (unique.includes(String(voterId))) {
    throw new UserFacingError("You can't vote for yourself. Please remove your own name and choose another member.", 400);
  }
  const required = choicesRequired(election, voterId);
  if (required === 0) throw new UserFacingError('There is no other member you can vote for in this election.', 400);
  if (unique.length !== required) {
    throw new UserFacingError(
      `Please choose ${required} member${required === 1 ? '' : 's'}: one for every place. You have chosen ${unique.length}.`,
      400
    );
  }
  return unique.map((id) => new mongoose.Types.ObjectId(id));
};

export const isVoter = (election: { voterIds?: mongoose.Types.ObjectId[] }, memberId: unknown) =>
  (election.voterIds || []).some((id) => String(id) === String(memberId));

/**
 * Records one vote. Exactly one vote per member per election (unique index): a second attempt, however it
 * races, gets 409. The election must still be open at the moment of saving.
 */
export const castVote = async (params: {
  election: { _id: mongoose.Types.ObjectId; tenantId: mongoose.Types.ObjectId; status: IElection['status']; endsAt: Date; slots: number; candidateIds?: mongoose.Types.ObjectId[]; voterIds?: mongoose.Types.ObjectId[] };
  voter: { _id: mongoose.Types.ObjectId; familyId?: mongoose.Types.ObjectId };
  candidateIds: unknown;
  channel: 'app' | 'link';
  userId?: mongoose.Types.ObjectId;
  verifiedPhone?: string;
}) => {
  const { election, voter } = params;
  if (!isOpen(election)) throw new UserFacingError('Voting for this election has closed.', 409);
  if (!isVoter(election, voter._id)) throw new UserFacingError('You are not on the voter list for this election.', 403);
  const selection = parseSelection(election, params.candidateIds, voter._id);

  try {
    const [vote] = await ElectionVote.create([
      {
        tenantId: election.tenantId,
        electionId: election._id,
        voterId: voter._id,
        voterFamilyId: voter.familyId,
        candidateIds: selection,
        channel: params.channel,
        ...(params.userId ? { userId: params.userId } : {}),
        ...(params.verifiedPhone ? { verifiedPhone: params.verifiedPhone } : {}),
      },
    ]);
    return vote;
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new UserFacingError('You have already voted in this election. A vote cannot be changed.', 409);
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface CandidateResult extends BallotCandidate {
  votes: number;
  /** Share of the voters who voted, in percent (one decimal). */
  percent: number;
  rank: number;
  /** Among the top `slots` by votes (ties at the cut-off are all marked `tied`). */
  isWinner: boolean;
  /** Has the same number of votes as the last winning place, so the cut-off needs a decision. */
  tied: boolean;
}

/**
 * Tally of an election. Candidates are ranked by votes (most first, then by name); places 1..slots win.
 * A candidate with no votes never wins. When candidates share the votes of the last winning place, every one
 * of them is marked `tied` and `tieAtCutoff` is set: the admin decides (positions are decided manually).
 */
export const tally = (
  slots: number,
  candidates: BallotCandidate[],
  votes: Array<{ candidateIds: Array<mongoose.Types.ObjectId | string> }>
): { candidates: CandidateResult[]; winners: CandidateResult[]; tieAtCutoff: boolean } => {
  const counts = new Map<string, number>();
  for (const vote of votes) for (const id of vote.candidateIds || []) counts.set(String(id), (counts.get(String(id)) || 0) + 1);
  const voted = votes.length;

  const ranked = candidates
    .map((c) => ({ ...c, votes: counts.get(c.id) || 0 }))
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  // Standard competition ranking: equal votes share a rank (1, 2, 2, 4).
  let lastVotes = -1;
  let lastRank = 0;
  const withRank = ranked.map((c, i) => {
    const rank = c.votes === lastVotes ? lastRank : i + 1;
    lastVotes = c.votes;
    lastRank = rank;
    return { ...c, rank };
  });

  const cutoffVotes = withRank.length >= slots ? withRank[slots - 1].votes : 0;
  const tiedAtCutoff =
    cutoffVotes > 0 && withRank.filter((c) => c.votes === cutoffVotes).length > 1 && withRank.length > slots && withRank[slots].votes === cutoffVotes;

  const results: CandidateResult[] = withRank.map((c, i) => ({
    ...c,
    percent: voted > 0 ? Math.round((c.votes / voted) * 1000) / 10 : 0,
    isWinner: i < slots && c.votes > 0,
    tied: tiedAtCutoff && c.votes === cutoffVotes,
  }));
  return { candidates: results, winners: results.filter((c) => c.isWinner), tieAtCutoff: tiedAtCutoff };
};

// ---------------------------------------------------------------------------
// Ballot token (public link)
// ---------------------------------------------------------------------------

const BALLOT_AUDIENCE = 'election-ballot';
const BALLOT_TTL = '30m';

const secret = (): string => {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  return process.env.JWT_SECRET;
};

export interface BallotClaims {
  electionId: string;
  memberId: string;
  tenantId: string;
  phone?: string;
}

/**
 * A short-lived token that lets the person who just proved who they are read the ballot and vote once. It has
 * its own audience, carries no user id, and so is refused as a session token everywhere else.
 */
export const signBallotToken = (claims: BallotClaims): string =>
  jwt.sign({ e: claims.electionId, m: claims.memberId, t: claims.tenantId, ...(claims.phone ? { p: claims.phone } : {}) }, secret(), {
    expiresIn: BALLOT_TTL,
    audience: BALLOT_AUDIENCE,
    algorithm: 'HS256',
  });

export const verifyBallotToken = (token: unknown): BallotClaims | null => {
  if (typeof token !== 'string' || token.length < 20 || token.length > 2000) return null;
  try {
    const decoded = jwt.verify(token, secret(), { audience: BALLOT_AUDIENCE, algorithms: ['HS256'] }) as any;
    if (!decoded?.e || !decoded?.m || !decoded?.t) return null;
    return { electionId: String(decoded.e), memberId: String(decoded.m), tenantId: String(decoded.t), phone: decoded.p };
  } catch {
    return null;
  }
};

/** Loads an election with its snapshot lists. */
export const loadElectionWithLists = (filter: Record<string, any>) =>
  Election.findOne(filter).select('+candidateIds +voterIds');
