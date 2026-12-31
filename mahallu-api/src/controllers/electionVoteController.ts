import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/authMiddleware';
import { Election, ElectionVote } from '../models/Election';
import Member from '../models/Member';
import Family from '../models/Family';
import Tenant from '../models/Tenant';
import {
  ballotOf,
  castVote,
  effectiveStatus,
  isOpen,
  isVoter,
  loadElectionWithLists,
  signBallotToken,
  verifyBallotToken,
} from '../services/electionService';
import { isValidId, MSG } from '../utils/scope';
import { sendFailure } from '../utils/userMessages';
import { canonicalPhone } from '../utils/phone';
import { isStoredPhone } from '../shared/phoneNumber';
import { regexLiteral } from '../utils/queryGuard';

/*
 * Voting.
 *
 *  - Member app (family heads, signed in): /api/member-user/elections...
 *  - Public link (any member on the voter list, not signed in): /api/election-vote/:code...
 *    The person proves who they are with their Family ID, a mobile number registered for the family (their own,
 *    the family's contact number, or another family member's) and their date of birth. That gives a 30-minute
 *    ballot token for reading the ballot and voting once.
 *
 * Public failures answer 400/403/404/409, never 401: a 401 makes the CMS end the browser's session.
 */

const publicUrl = (code?: string): string | undefined => {
  const base = (process.env.PUBLIC_WEB_URL || '').trim().replace(/\/+$/, '');
  return base && code ? `${base}/vote/${code}` : undefined;
};

const pickTitle = (e: any) => ({ id: String(e._id), title: e.title, titleMl: e.titleMl, description: e.description, slots: e.slots, endsAt: e.endsAt });

// ---------------------------------------------------------------------------
// Member app (family heads)
// ---------------------------------------------------------------------------

const ownMember = async (req: AuthRequest, res: Response) => {
  if (!req.user?.memberId) {
    res.status(404).json({ success: false, message: "Your profile isn't linked to a member record yet. Please contact your Mahallu admin." });
    return null;
  }
  const member: any = await Member.findById(req.user.memberId).select('tenantId familyId name').lean();
  if (!member) {
    res.status(404).json({ success: false, message: "We couldn't find your member record. Please contact your Mahallu admin." });
    return null;
  }
  return member;
};

/** GET /member-user/elections: elections of the member's Mahallu (open first), with their own voting state. */
export const listMyElections = async (req: AuthRequest, res: Response) => {
  try {
    const member = await ownMember(req, res);
    if (!member) return;
    const elections: any[] = await Election.find({ tenantId: member.tenantId, status: { $in: ['published', 'closed'] } })
      .select('+voterIds')
      .sort({ endsAt: -1 })
      .limit(50)
      .lean();
    const votes: any[] = await ElectionVote.find({ electionId: { $in: elections.map((e) => e._id) }, voterId: member._id })
      .select('electionId createdAt')
      .lean();
    const votedAt = new Map(votes.map((v) => [String(v.electionId), v.createdAt]));

    const data = elections
      .map((e) => {
        const status = effectiveStatus(e);
        const eligible = isVoter(e, member._id);
        const hasVoted = votedAt.has(String(e._id));
        return {
          ...pickTitle(e),
          status,
          eligible,
          hasVoted,
          votedAt: votedAt.get(String(e._id)),
          canVote: status === 'published' && eligible && !hasVoted,
          candidateCount: e.candidateCount,
          publicCode: e.publicCode,
          voteUrl: publicUrl(e.publicCode),
        };
      })
      .sort((a, b) => Number(b.status === 'published') - Number(a.status === 'published'));
    res.json({ success: true, data });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the elections right now. Please try again.");
  }
};

/**
 * GET /member-user/elections/:id: the election, the member's own voting state, and the ballot (every candidate
 * and the families, for search and a family filter) when they can vote or have voted.
 */
export const getMyElection = async (req: AuthRequest, res: Response) => {
  try {
    const member = await ownMember(req, res);
    if (!member) return;
    if (!isValidId(req.params.id)) return res.status(400).json({ success: false, message: MSG.badId });
    const election: any = await loadElectionWithLists({ _id: req.params.id, tenantId: member.tenantId, status: { $in: ['published', 'closed'] } }).lean();
    if (!election) return res.status(404).json({ success: false, message: "We couldn't find that election." });

    const status = effectiveStatus(election);
    const eligible = isVoter(election, member._id);
    const vote: any = await ElectionVote.findOne({ electionId: election._id, voterId: member._id }).select('candidateIds createdAt').lean();
    const canVote = status === 'published' && eligible && !vote;
    const ballot = canVote || vote ? await ballotOf(election) : { candidates: [], families: [] };

    res.json({
      success: true,
      data: {
        ...pickTitle(election),
        status,
        eligible,
        hasVoted: Boolean(vote),
        votedAt: vote?.createdAt,
        myChoices: vote ? (vote.candidateIds || []).map(String) : [],
        canVote,
        candidateCount: election.candidateCount,
        publicCode: election.publicCode,
        voteUrl: publicUrl(election.publicCode),
        // Nobody votes for themselves: the voter is left off their own ballot (but kept for showing a past vote).
        candidates: canVote ? ballot.candidates.filter((c) => c.id !== String(member._id)) : ballot.candidates,
        families: ballot.families,
      },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the election right now. Please try again.");
  }
};

/** POST /member-user/elections/:id/vote { candidateIds: [...] } */
export const voteInMyElection = async (req: AuthRequest, res: Response) => {
  try {
    const member = await ownMember(req, res);
    if (!member) return;
    if (!isValidId(req.params.id)) return res.status(400).json({ success: false, message: MSG.badId });
    const election: any = await loadElectionWithLists({ _id: req.params.id, tenantId: member.tenantId, status: { $in: ['published', 'closed'] } }).lean();
    if (!election) return res.status(404).json({ success: false, message: "We couldn't find that election." });

    const vote = await castVote({
      election,
      voter: member,
      candidateIds: req.body?.candidateIds,
      channel: 'app',
      userId: req.user?._id ? new mongoose.Types.ObjectId(String(req.user._id)) : undefined,
    });
    res.status(201).json({
      success: true,
      data: { votedAt: vote.createdAt, choices: vote.candidateIds.map(String) },
      message: 'Thank you. Your vote has been recorded.',
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't record your vote. Please try again.");
  }
};

// ---------------------------------------------------------------------------
// Public link
// ---------------------------------------------------------------------------

const CODE_PATTERN = /^[a-z0-9]{6,20}$/;
const MISMATCH = "We couldn't match these details. Please check the Family ID, mobile number and date of birth, or contact your Mahallu office.";

const byCode = async (code: unknown, withLists = false) => {
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) return null;
  const filter = { publicCode: code, status: { $in: ['published', 'closed', 'cancelled'] } };
  return (withLists ? loadElectionWithLists(filter) : Election.findOne(filter)).lean() as Promise<any>;
};

/** The IST calendar day of a stored date (dates of birth are stored at local or UTC midnight: both give the right day). */
const istDay = (value: Date | string): string => {
  const d = new Date(new Date(value).getTime() + (5 * 60 + 30) * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};

/** 'YYYY-MM-DD' or 'DD-MM-YYYY' / 'DD/MM/YYYY' typed by the voter, as 'YYYY-MM-DD'. */
const typedDay = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
};

/** GET /election-vote/:code: what the link is for (no personal data). */
export const getPublicElection = async (req: Request, res: Response) => {
  try {
    const election = await byCode(req.params.code);
    if (!election) return res.status(404).json({ success: false, message: 'This voting link is not valid. Please check it with your Mahallu.' });
    const tenant: any = await Tenant.findById(election.tenantId).select('name').lean();
    res.json({
      success: true,
      data: {
        title: election.title,
        titleMl: election.titleMl,
        description: election.description,
        slots: election.slots,
        endsAt: election.endsAt,
        status: effectiveStatus(election),
        candidateCount: election.candidateCount,
        mahalluName: tenant?.name,
      },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't open this election right now. Please try again.");
  }
};

/**
 * POST /election-vote/:code/verify { familyId, phone, dateOfBirth, memberId? }
 * Finds the voter. When two members of the family share the date of birth (twins), answers `needsChoice` with
 * their names, and the voter sends the same details again with `memberId`.
 */
export const verifyPublicVoter = async (req: Request, res: Response) => {
  try {
    const election = await byCode(req.params.code, true);
    if (!election) return res.status(404).json({ success: false, message: 'This voting link is not valid. Please check it with your Mahallu.' });
    if (!isOpen(election)) return res.status(409).json({ success: false, message: 'Voting for this election has closed.' });

    const familyCode = typeof req.body?.familyId === 'string' ? req.body.familyId.trim().slice(0, 40) : '';
    const phone = canonicalPhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
    const day = typedDay(req.body?.dateOfBirth);
    if (!familyCode || !isStoredPhone(phone) || !day) {
      return res.status(400).json({ success: false, message: 'Please enter your Family ID, a full mobile number and your date of birth.' });
    }

    const family: any = await Family.findOne({
      tenantId: election.tenantId,
      mahallId: new RegExp(`^${regexLiteral(familyCode)}$`, 'i'),
    })
      .select('_id contactNo')
      .lean();
    if (!family) return res.status(400).json({ success: false, message: MISMATCH });

    const members: any[] = await Member.find({ tenantId: election.tenantId, familyId: family._id, status: 'active', isDead: { $ne: true } })
      .select('name mahallId familyId phone dateOfBirth')
      .lean();
    const familyPhones = new Set([family.contactNo, ...members.map((m) => m.phone)].map((p) => canonicalPhone(p)).filter(isStoredPhone));
    if (!familyPhones.has(phone)) return res.status(400).json({ success: false, message: MISMATCH });

    let matches = members.filter((m) => m.dateOfBirth && istDay(m.dateOfBirth) === day);
    if (isValidId(req.body?.memberId)) matches = matches.filter((m) => String(m._id) === String(req.body.memberId));
    if (matches.length === 0) return res.status(400).json({ success: false, message: MISMATCH });
    if (matches.length > 1) {
      return res.json({
        success: true,
        data: { needsChoice: true, choices: matches.map((m) => ({ memberId: String(m._id), name: m.name })) },
      });
    }

    const voter = matches[0];
    if (!isVoter(election, voter._id)) {
      return res.status(403).json({
        success: false,
        message: 'You are not on the voter list for this election. Please contact your Mahallu office if you think this is wrong.',
      });
    }
    const voted: any = await ElectionVote.findOne({ electionId: election._id, voterId: voter._id }).select('createdAt').lean();
    if (voted) {
      return res.status(409).json({ success: false, message: 'You have already voted in this election. Thank you.', votedAt: voted.createdAt });
    }

    res.json({
      success: true,
      data: {
        ballotToken: signBallotToken({
          electionId: String(election._id),
          memberId: String(voter._id),
          tenantId: String(election.tenantId),
          phone,
        }),
        expiresInSeconds: 30 * 60,
        voter: { name: voter.name, memberCode: voter.mahallId },
      },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't check your details right now. Please try again.");
  }
};

/** The election and voter a ballot token is good for, or null after answering. */
const fromToken = async (req: Request, res: Response) => {
  const claims = verifyBallotToken(req.body?.ballotToken);
  const election = claims ? await byCode(req.params.code, true) : null;
  if (!claims || !election || String(election._id) !== claims.electionId || String(election.tenantId) !== claims.tenantId) {
    res.status(403).json({ success: false, message: 'Your session for this election has expired. Please enter your details again.', expired: true });
    return null;
  }
  const voter: any = await Member.findOne({ _id: claims.memberId, tenantId: election.tenantId }).select('name mahallId familyId').lean();
  if (!voter) {
    res.status(403).json({ success: false, message: 'Your session for this election has expired. Please enter your details again.', expired: true });
    return null;
  }
  return { claims, election, voter };
};

/** POST /election-vote/:code/ballot { ballotToken }: every candidate and the families, for the voter. */
export const getPublicBallot = async (req: Request, res: Response) => {
  try {
    const ctx = await fromToken(req, res);
    if (!ctx) return;
    const { election, voter } = ctx;
    const voted = await ElectionVote.exists({ electionId: election._id, voterId: voter._id });
    const ballot = await ballotOf(election);
    res.json({
      success: true,
      data: {
        ...pickTitle(election),
        id: undefined,
        status: effectiveStatus(election),
        hasVoted: Boolean(voted),
        voter: { id: String(voter._id), name: voter.name, memberCode: voter.mahallId },
        candidates: ballot.candidates.filter((c) => c.id !== String(voter._id)),
        families: ballot.families,
      },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the ballot right now. Please try again.");
  }
};

/** POST /election-vote/:code/vote { ballotToken, candidateIds: [...] } */
export const castPublicVote = async (req: Request, res: Response) => {
  try {
    const ctx = await fromToken(req, res);
    if (!ctx) return;
    const vote = await castVote({
      election: ctx.election,
      voter: ctx.voter,
      candidateIds: req.body?.candidateIds,
      channel: 'link',
      verifiedPhone: ctx.claims.phone,
    });
    res.status(201).json({
      success: true,
      data: { votedAt: vote.createdAt, choices: vote.candidateIds.map(String) },
      message: 'Thank you. Your vote has been recorded.',
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't record your vote. Please try again.");
  }
};
