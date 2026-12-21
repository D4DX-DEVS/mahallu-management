import { Response } from 'express';
import mongoose from 'mongoose';
import { AuthRequest } from '../middleware/authMiddleware';
import { Election, ElectionVote, EligibilityRules, GenderRule } from '../models/Election';
import Member from '../models/Member';
import User from '../models/User';
import Notification from '../models/Notification';
import { sendPushToUsers } from '../services/oneSignalService';
import {
  ballotOf,
  computeEligibility,
  effectiveStatus,
  loadElectionWithLists,
  minCandidates,
  newPublicCode,
  tally,
} from '../services/electionService';
import { requireWriteScope, isValidId, MSG, sendBadRequest } from '../utils/scope';
import { sendFailure, UserFacingError } from '../utils/userMessages';
import { isDuplicateKeyError } from '../utils/idCounter';
import { regexLiteral } from '../utils/queryGuard';

/*
 * Mahallu admin side of elections: set up (draft), publish, follow and close an election, and read its result.
 * Every endpoint works inside one Mahallu (a super admin picks one first).
 */

const GENDERS: readonly GenderRule[] = ['any', 'male', 'female'];
const NOT_FOUND = "We couldn't find that election. It may have been removed.";

const actorId = (req: AuthRequest) =>
  req.user?._id && mongoose.Types.ObjectId.isValid(String(req.user._id)) ? new mongoose.Types.ObjectId(String(req.user._id)) : undefined;

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' ? value.trim().slice(0, max) : undefined;

const intIn = (value: unknown, min: number, max: number): number | undefined | null => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** Rules from the body, or an error message. */
export const parseRules = (raw: unknown, label: string): EligibilityRules | string => {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return `Please check the ${label} rules.`;
  const src = raw as Record<string, unknown>;
  const minAge = intIn(src.minAge, 0, 150);
  const maxAge = intIn(src.maxAge, 0, 150);
  if (minAge === null || maxAge === null) return `Please enter ${label} ages between 0 and 150.`;
  if (minAge !== undefined && maxAge !== undefined && maxAge < minAge) {
    return `The ${label} maximum age must be the same as or above the minimum age.`;
  }
  const gender = src.gender === undefined || src.gender === null || src.gender === '' ? 'any' : src.gender;
  if (!GENDERS.includes(gender as GenderRule)) return `Please choose who can be a ${label}: anyone, men or women.`;
  const rules: EligibilityRules = { gender: gender as GenderRule };
  if (minAge !== undefined) rules.minAge = minAge;
  if (maxAge !== undefined) rules.maxAge = maxAge;
  return rules;
};

const parseEndsAt = (value: unknown): Date | string => {
  if (typeof value !== 'string' && !(value instanceof Date)) return 'Please choose the date and time voting closes.';
  const date = new Date(value as string);
  if (Number.isNaN(date.getTime())) return 'Please choose a valid date and time for voting to close.';
  if (date.getTime() <= Date.now() + 60 * 1000) return 'Voting must close at a time in the future.';
  if (date.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) return 'Voting must close within a year.';
  return date;
};

/** Fields for create (all) or update (the ones given). Throws a 400 UserFacingError. */
const parseElectionBody = (body: any, partial: boolean): Record<string, any> => {
  const src = body && typeof body === 'object' ? body : {};
  const out: Record<string, any> = {};
  const fail = (message: string) => {
    throw new UserFacingError(message, 400);
  };

  if (!partial || src.title !== undefined) {
    const title = text(src.title, 200);
    if (!title || title.length < 2) fail('Please enter a title for the election (2 to 200 characters).');
    out.title = title;
  }
  if (src.titleMl !== undefined) out.titleMl = text(src.titleMl, 200) ?? '';
  if (src.description !== undefined) out.description = text(src.description, 2000) ?? '';
  if (!partial || src.slots !== undefined) {
    const slots = intIn(src.slots, 1, 100);
    if (!slots) fail('Please enter how many members are to be elected (1 to 100).');
    out.slots = slots;
  }
  if (!partial || src.endsAt !== undefined) {
    const endsAt = parseEndsAt(src.endsAt);
    if (typeof endsAt === 'string') fail(endsAt);
    out.endsAt = endsAt;
  }
  for (const [field, label] of [
    ['candidateRules', 'candidate'],
    ['voterRules', 'voter'],
  ] as const) {
    if (!partial || src[field] !== undefined) {
      const rules = parseRules(src[field], label);
      if (typeof rules === 'string') fail(rules);
      out[field] = rules;
    }
  }
  return out;
};

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export const electionView = (doc: any, extra: Record<string, unknown> = {}) => ({
  id: String(doc._id),
  title: doc.title,
  titleMl: doc.titleMl,
  description: doc.description,
  slots: doc.slots,
  candidateRules: doc.candidateRules || {},
  voterRules: doc.voterRules || {},
  endsAt: doc.endsAt,
  status: effectiveStatus(doc),
  storedStatus: doc.status,
  publicCode: doc.publicCode,
  candidateCount: doc.candidateCount,
  voterCount: doc.voterCount,
  publishedAt: doc.publishedAt,
  closedAt: doc.closedAt,
  cancelledAt: doc.cancelledAt,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
  ...extra,
});

const tenantOf = (req: AuthRequest, res: Response): string | null => {
  const caller = requireWriteScope(req, res);
  return caller ? caller.tenantId : null;
};

const idOrFail = (req: AuthRequest, res: Response): string | null => {
  if (!isValidId(req.params.id)) {
    sendBadRequest(res, MSG.badId);
    return null;
  }
  return req.params.id;
};

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

/** GET /elections */
export const listElections = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const elections = await Election.find({ tenantId }).sort({ createdAt: -1 }).limit(200).lean();
    const ids = elections.map((e: any) => e._id);
    const counts = ids.length
      ? await ElectionVote.aggregate([
          { $match: { tenantId: new mongoose.Types.ObjectId(tenantId), electionId: { $in: ids } } },
          { $group: { _id: '$electionId', voted: { $sum: 1 } } },
        ])
      : [];
    const voted = new Map(counts.map((c: any) => [String(c._id), c.voted]));
    res.json({ success: true, data: elections.map((e: any) => electionView(e, { votedCount: voted.get(String(e._id)) || 0 })) });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the elections right now. Please try again.");
  }
};

/** GET /elections/:id */
export const getElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const election = await Election.findOne({ _id: id, tenantId }).lean();
    if (!election) return res.status(404).json({ success: false, message: NOT_FOUND });
    const votedCount = await ElectionVote.countDocuments({ tenantId, electionId: id });
    res.json({ success: true, data: electionView(election, { votedCount }) });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the election right now. Please try again.");
  }
};

/** POST /elections: a draft. */
export const createElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const fields = parseElectionBody(req.body, false);
    const election = await Election.create({ ...fields, tenantId, status: 'draft', createdBy: actorId(req) });
    res.status(201).json({ success: true, data: electionView(election.toObject ? election.toObject() : election, { votedCount: 0 }) });
  } catch (error) {
    sendFailure(res, error, "We couldn't save the election. Please try again.");
  }
};

/**
 * PUT /elections/:id
 * A draft can change everything. A published election can only change its title, description and closing
 * time (to extend or shorten voting): its rules and slots are what people are voting under.
 */
export const updateElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const existing: any = await Election.findOne({ _id: id, tenantId }).lean();
    if (!existing) return res.status(404).json({ success: false, message: NOT_FOUND });

    const fields = parseElectionBody(req.body, true);
    if (existing.status === 'published') {
      const locked = ['slots', 'candidateRules', 'voterRules'].filter((f) => f in fields);
      if (locked.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Slots and rules can't change after the election is published. You can change the title, description and closing time.",
        });
      }
    } else if (existing.status !== 'draft') {
      return res.status(409).json({ success: false, message: "A closed or cancelled election can't be changed." });
    }
    if (Object.keys(fields).length === 0) return res.json({ success: true, data: electionView(existing) });

    const updated = await Election.findOneAndUpdate(
      { _id: id, tenantId, status: existing.status },
      { $set: fields },
      { new: true, runValidators: true }
    ).lean();
    if (!updated) return res.status(409).json({ success: false, message: 'This election was changed meanwhile. Please refresh and try again.' });
    const votedCount = await ElectionVote.countDocuments({ tenantId, electionId: id });
    res.json({ success: true, data: electionView(updated, { votedCount }) });
  } catch (error) {
    sendFailure(res, error, "We couldn't update the election. Please try again.");
  }
};

/** DELETE /elections/:id: drafts only (a published election keeps its record; cancel it instead). */
export const deleteElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const removed = await Election.findOneAndDelete({ _id: id, tenantId, status: 'draft' }).lean();
    if (!removed) {
      const exists = await Election.exists({ _id: id, tenantId });
      return exists
        ? res.status(409).json({ success: false, message: 'Only a draft election can be deleted. Cancel a published election instead.' })
        : res.status(404).json({ success: false, message: NOT_FOUND });
    }
    res.json({ success: true, message: 'Election deleted' });
  } catch (error) {
    sendFailure(res, error, "We couldn't delete the election. Please try again.");
  }
};

// ---------------------------------------------------------------------------
// Eligibility preview, publish, close, cancel
// ---------------------------------------------------------------------------

/** POST /elections/eligibility-preview { candidateRules, voterRules }: how many members each rule set lets in. */
export const previewEligibility = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    if (!tenantId) return;
    const candidateRules = parseRules(req.body?.candidateRules, 'candidate');
    if (typeof candidateRules === 'string') return sendBadRequest(res, candidateRules);
    const voterRules = parseRules(req.body?.voterRules, 'voter');
    if (typeof voterRules === 'string') return sendBadRequest(res, voterRules);
    const { stats } = await computeEligibility(tenantId, candidateRules, voterRules);
    res.json({ success: true, data: stats });
  } catch (error) {
    sendFailure(res, error, "We couldn't count the eligible members right now. Please try again.");
  }
};

/** In-app notification and push to the family heads on the voter list. Best-effort: never fails the publish. */
const notifyFamilyHeads = async (election: any, headIds: mongoose.Types.ObjectId[]) => {
  try {
    if (headIds.length === 0) return;
    const users = await User.find({ tenantId: election.tenantId, role: 'member', status: 'active', memberId: { $in: headIds } })
      .select('_id memberId oneSignalPlayerId')
      .lean();
    const closes = new Date(election.endsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
    const title = `Election: ${election.title}`;
    const message = `Voting is open until ${closes}. Choose ${election.slots} member${election.slots === 1 ? '' : 's'} for the Mahallu committee.`;
    const notification = await Notification.create({
      tenantId: election.tenantId,
      recipientType: 'member',
      recipientIds: [...users.map((u: any) => u._id), ...headIds],
      title,
      message,
      type: 'info',
      link: `/member/elections/${election._id}`,
      pushStatus: 'pending',
    });
    const push = await sendPushToUsers(users as any, {
      title,
      message,
      data: { type: 'election', electionId: String(election._id), link: `/member/elections/${election._id}` },
    });
    await Notification.updateOne(
      { _id: notification._id },
      { $set: { pushStatus: push.status, pushIds: push.ids, pushRecipients: push.recipients, pushError: push.error, pushedAt: new Date() } }
    );
  } catch (err: any) {
    console.error('[election] could not notify family heads:', err?.message || err);
  }
};

/**
 * POST /elections/:id/publish
 * Fixes who may stand and who may vote (as of now), gives the election its public link code, opens voting and
 * tells the family heads on the voter list.
 */
export const publishElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const draft: any = await Election.findOne({ _id: id, tenantId }).lean();
    if (!draft) return res.status(404).json({ success: false, message: NOT_FOUND });
    if (draft.status !== 'draft') return res.status(409).json({ success: false, message: 'This election is already published.' });
    if (new Date(draft.endsAt).getTime() <= Date.now() + 60 * 1000) {
      return sendBadRequest(res, 'The closing time has passed. Please set a closing time in the future, then publish.');
    }

    const now = new Date();
    const { candidates, voters, stats } = await computeEligibility(tenantId, draft.candidateRules || {}, draft.voterRules || {}, now);
    if (candidates.length < draft.slots) {
      return sendBadRequest(
        res,
        `Only ${candidates.length} member${candidates.length === 1 ? '' : 's'} can stand under the candidate rules, but ${draft.slots} are to be elected. Please lower the slots or widen the rules.`
      );
    }
    const needed = minCandidates(draft.slots, stats.votersWhoAreCandidates);
    if (candidates.length < needed) {
      return sendBadRequest(
        res,
        `Every voter must choose ${draft.slots} members other than themselves, so at least ${needed} members must be able to stand. Only ${candidates.length} can under the candidate rules. Please lower the slots or widen the rules.`
      );
    }
    if (voters.length === 0) return sendBadRequest(res, 'No member can vote under the voter rules. Please widen the rules.');

    let published: any = null;
    for (let attempt = 0; attempt < 5 && !published; attempt++) {
      try {
        published = await Election.findOneAndUpdate(
          { _id: id, tenantId, status: 'draft' },
          {
            $set: {
              status: 'published',
              publicCode: newPublicCode(),
              candidateIds: candidates.map((m) => m._id),
              voterIds: voters.map((m) => m._id),
              candidateCount: candidates.length,
              voterCount: voters.length,
              publishedAt: now,
              publishedBy: actorId(req),
            },
          },
          { new: true }
        ).lean();
        if (!published) return res.status(409).json({ success: false, message: 'This election is already published.' });
      } catch (err) {
        if (!isDuplicateKeyError(err, 'publicCode') || attempt === 4) throw err;
      }
    }

    void notifyFamilyHeads(
      published,
      voters.filter((m) => m.isFamilyHead === true).map((m) => m._id)
    );
    const { candidateIds: _c, voterIds: _v, ...rest } = published;
    res.json({ success: true, data: electionView(rest, { votedCount: 0 }), message: 'Election published. Voting is open.' });
  } catch (error) {
    sendFailure(res, error, "We couldn't publish the election. Please try again.");
  }
};

/** POST /elections/:id/close: ends voting now. */
export const closeElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const updated = await Election.findOneAndUpdate(
      { _id: id, tenantId, status: 'published' },
      { $set: { status: 'closed', closedAt: new Date(), closedBy: actorId(req) } },
      { new: true }
    ).lean();
    if (!updated) {
      const exists = await Election.exists({ _id: id, tenantId });
      return exists
        ? res.status(409).json({ success: false, message: 'Only an election that is open for voting can be closed.' })
        : res.status(404).json({ success: false, message: NOT_FOUND });
    }
    const votedCount = await ElectionVote.countDocuments({ tenantId, electionId: id });
    res.json({ success: true, data: electionView(updated, { votedCount }), message: 'Voting closed.' });
  } catch (error) {
    sendFailure(res, error, "We couldn't close the election. Please try again.");
  }
};

/** POST /elections/:id/cancel: calls off a published election. Votes already cast are kept for the record. */
export const cancelElection = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = tenantOf(req, res);
    const id = tenantId && idOrFail(req, res);
    if (!tenantId || !id) return;
    const updated = await Election.findOneAndUpdate(
      { _id: id, tenantId, status: { $in: ['published', 'closed'] } },
      { $set: { status: 'cancelled', cancelledAt: new Date() } },
      { new: true }
    ).lean();
    if (!updated) {
      const exists = await Election.exists({ _id: id, tenantId });
      return exists
        ? res.status(409).json({ success: false, message: 'Only a published election can be cancelled. Delete a draft instead.' })
        : res.status(404).json({ success: false, message: NOT_FOUND });
    }
    res.json({ success: true, data: electionView(updated), message: 'Election cancelled.' });
  } catch (error) {
    sendFailure(res, error, "We couldn't cancel the election. Please try again.");
  }
};

// ---------------------------------------------------------------------------
// Results, voters, candidates
// ---------------------------------------------------------------------------

const loadPublished = async (req: AuthRequest, res: Response) => {
  const tenantId = tenantOf(req, res);
  const id = tenantId && idOrFail(req, res);
  if (!tenantId || !id) return null;
  const election: any = await loadElectionWithLists({ _id: id, tenantId }).lean();
  if (!election) {
    res.status(404).json({ success: false, message: NOT_FOUND });
    return null;
  }
  if (election.status === 'draft') {
    res.status(409).json({ success: false, message: 'This election is not published yet, so there are no votes.' });
    return null;
  }
  return { tenantId, id, election };
};

/**
 * GET /elections/:id/results
 * Turnout (voters, voted, pending, by app / link) and every candidate ranked by votes, the top `slots` marked
 * as winners. Live while voting is open.
 */
export const getElectionResults = async (req: AuthRequest, res: Response) => {
  try {
    const ctx = await loadPublished(req, res);
    if (!ctx) return;
    const { election, tenantId, id } = ctx;
    const [ballot, votes] = await Promise.all([
      ballotOf(election),
      ElectionVote.find({ tenantId, electionId: id }).select('candidateIds channel createdAt').lean(),
    ]);
    const result = tally(election.slots, ballot.candidates, votes as any[]);
    const voters = election.voterCount ?? (election.voterIds || []).length;
    const voted = votes.length;
    const selections = (votes as any[]).reduce((s, v) => s + (v.candidateIds?.length || 0), 0);
    const lastVoteAt = (votes as any[]).reduce<Date | null>((latest, v) => (!latest || v.createdAt > latest ? v.createdAt : latest), null);
    const { candidateIds: _c, voterIds: _v, ...rest } = election;

    res.json({
      success: true,
      data: {
        election: electionView(rest, { votedCount: voted }),
        stats: {
          voters,
          voted,
          pending: Math.max(0, voters - voted),
          turnout: voters > 0 ? Math.round((voted / voters) * 1000) / 10 : 0,
          byChannel: {
            app: (votes as any[]).filter((v) => v.channel === 'app').length,
            link: (votes as any[]).filter((v) => v.channel === 'link').length,
          },
          averageChoices: voted > 0 ? Math.round((selections / voted) * 10) / 10 : 0,
          lastVoteAt,
        },
        candidates: result.candidates,
        winners: result.winners,
        tieAtCutoff: result.tieAtCutoff,
      },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the results right now. Please try again.");
  }
};

/**
 * GET /elections/:id/voters?status=all|voted|pending&search=&familyId=&page=&limit=
 * The voter list: who voted (when, how, and for whom) and who has not voted yet.
 */
export const getElectionVoters = async (req: AuthRequest, res: Response) => {
  try {
    const ctx = await loadPublished(req, res);
    if (!ctx) return;
    const { election, tenantId, id } = ctx;
    const status = ['voted', 'pending'].includes(String(req.query.status)) ? String(req.query.status) : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const familyId = isValidId(req.query.familyId) ? String(req.query.familyId) : '';
    const page = Math.max(parseInt(String(req.query.page)) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit)) || 25, 1), 100);

    const [members, votes, candidateMembers] = await Promise.all([
      Member.find({ _id: { $in: election.voterIds || [] }, tenantId })
        .select('name mahallId familyId familyName phone isFamilyHead')
        .populate('familyId', 'houseName mahallId')
        .lean(),
      ElectionVote.find({ tenantId, electionId: id }).select('voterId candidateIds channel createdAt verifiedPhone').lean(),
      Member.find({ _id: { $in: election.candidateIds || [] }, tenantId }).select('name mahallId').lean(),
    ]);
    const candidateName = new Map((candidateMembers as any[]).map((m) => [String(m._id), { id: String(m._id), name: m.name, memberCode: m.mahallId }]));
    const voteByVoter = new Map((votes as any[]).map((v) => [String(v.voterId), v]));

    let rows = (members as any[]).map((m) => {
      const vote = voteByVoter.get(String(m._id));
      // populated: the family document; not populated (or the family is gone): an id or null
      const fam = m.familyId && typeof m.familyId === 'object' && !(m.familyId instanceof mongoose.Types.ObjectId) ? m.familyId : null;
      return {
        memberId: String(m._id),
        name: m.name,
        memberCode: m.mahallId,
        familyId: fam ? String(fam._id) : m.familyId ? String(m.familyId) : undefined,
        familyName: fam?.houseName || m.familyName,
        familyCode: fam?.mahallId,
        phone: m.phone,
        isFamilyHead: m.isFamilyHead === true,
        voted: Boolean(vote),
        votedAt: vote?.createdAt,
        channel: vote?.channel,
        choices: vote ? (vote.candidateIds || []).map((cid: any) => candidateName.get(String(cid)) || { id: String(cid), name: 'Unknown member' }) : [],
      };
    });

    const counts = { all: rows.length, voted: rows.filter((r) => r.voted).length, pending: rows.filter((r) => !r.voted).length };
    const familyMap = new Map<string, { id: string; name?: string; code?: string }>();
    for (const r of rows) if (r.familyId && !familyMap.has(r.familyId)) familyMap.set(r.familyId, { id: r.familyId, name: r.familyName, code: r.familyCode });
    const families = [...familyMap.values()].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (status !== 'all') rows = rows.filter((r) => (status === 'voted' ? r.voted : !r.voted));
    if (familyId) rows = rows.filter((r) => r.familyId === familyId);
    if (search) {
      const re = new RegExp(regexLiteral(search), 'i');
      rows = rows.filter((r) => re.test(r.name || '') || re.test(r.memberCode || '') || re.test(r.familyName || '') || re.test(r.familyCode || '') || re.test(r.phone || ''));
    }
    rows.sort((a, b) =>
      a.voted !== b.voted
        ? a.voted
          ? -1
          : 1
        : a.voted
          ? new Date(b.votedAt).getTime() - new Date(a.votedAt).getTime()
          : (a.name || '').localeCompare(b.name || '')
    );

    const total = rows.length;
    const totalPages = Math.max(Math.ceil(total / limit), 1);
    res.json({
      success: true,
      data: rows.slice((page - 1) * limit, page * limit),
      counts,
      families,
      pagination: { page, limit, total, totalPages },
    });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the voter list right now. Please try again.");
  }
};

/** GET /elections/:id/candidates: the ballot (every candidate, and the families for a filter). */
export const getElectionCandidates = async (req: AuthRequest, res: Response) => {
  try {
    const ctx = await loadPublished(req, res);
    if (!ctx) return;
    res.json({ success: true, data: await ballotOf(ctx.election) });
  } catch (error) {
    sendFailure(res, error, "We couldn't load the candidates right now. Please try again.");
  }
};
