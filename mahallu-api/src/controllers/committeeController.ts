import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Committee from '../models/Committee';
import Meeting from '../models/Meeting';
import Member from '../models/Member';
import { AuthRequest } from '../middleware/authMiddleware';
import { getPaginationParams, createPaginationResponse } from '../utils/pagination';
import { termWarningCutoff } from '../services/committeeTermService';

import { sendFailure } from '../utils/userMessages';
import { regexLiteral } from '../utils/queryGuard';
import { verifyTenantOwnership } from '../utils/tenantCheck';
import { runAtomic } from '../utils/transaction';

export const getAllCommittees = async (req: AuthRequest, res: Response) => {
  try {
    const { status, search, tenantId, expiring } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query: any = {};

    // Apply tenant filter - req.tenantId includes x-tenant-id header for super admin viewing as tenant
    if (req.tenantId) {
      query.tenantId = req.tenantId;
    } else if (tenantId && req.isSuperAdmin) {
      query.tenantId = tenantId;
    }

    // Earlier Mahallu committee terms live under /committees/mahallu/history, not in this list.
    query.kind = { $ne: 'mahallu_past' };
    if (status) query.status = status;
    if (search) {
      query.name = { $regex: regexLiteral(search), $options: 'i' };
    }
    // Committees whose term ends within the warning window (spec 29)
    if (expiring === 'true') {
      query.termEndDate = { $ne: null, $lte: termWarningCutoff() };
    }

    const [committees, total] = await Promise.all([
      Committee.find(query)
        .populate('members', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Committee.countDocuments(query),
    ]);

    res.json(createPaginationResponse(committees, total, page, limit));
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the committees right now. Please try again.');
  }
};

export const getCommitteeById = async (req: AuthRequest, res: Response) => {
  try {
    const committee = await Committee.findById(req.params.id)
      .populate('members', 'name familyName');
    if (!committee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }

    if (!verifyTenantOwnership(req, res, committee.tenantId, 'Committee')) {
      return;
    }

    res.json({ success: true, data: committee });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the committee right now. Please try again.');
  }
};

export const createCommittee = async (req: AuthRequest, res: Response) => {
  try {
    // The Mahallu committee is managed only through /committees/mahallu.
    const { kind: _kind, officeBearers: _officeBearers, ...body } = req.body;
    const committeeData = {
      ...body,
      tenantId: req.tenantId || req.body.tenantId,
    };

    if (!committeeData.tenantId && !req.isSuperAdmin) {
      return res.status(400).json({
        success: false,
        message: 'Please select a Mahallu before continuing.',
      });
    }

    const committee = new Committee(committeeData);
    await committee.save();
    const populated = await Committee.findById(committee._id).populate('members', 'name');
    res.status(201).json({ success: true, data: populated });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t save the committee. Please try again.');
  }
};

export const updateCommittee = async (req: AuthRequest, res: Response) => {
  try {
    const existingCommittee = await Committee.findById(req.params.id);
    if (!existingCommittee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }

    if (!verifyTenantOwnership(req, res, existingCommittee.tenantId, 'Committee')) {
      return;
    }
    // Earlier Mahallu committee terms are kept as history and changed only under /committees/mahallu/history.
    if (existingCommittee.kind === PAST_KIND) {
      return res.status(409).json({ success: false, message: PAST_TERM_MESSAGE });
    }

    const { kind: _kind, officeBearers: _officeBearers, ...body } = req.body;
    const committee = await Committee.findByIdAndUpdate(
      req.params.id,
      body,
      { new: true, runValidators: true }
    ).populate('members', 'name');
    if (!committee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }
    res.json({ success: true, data: committee });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the committee. Please try again.');
  }
};

export const deleteCommittee = async (req: AuthRequest, res: Response) => {
  try {
    const existingCommittee = await Committee.findById(req.params.id);
    if (!existingCommittee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }

    if (!verifyTenantOwnership(req, res, existingCommittee.tenantId, 'Committee')) {
      return;
    }
    // Earlier Mahallu committee terms are kept as history and changed only under /committees/mahallu/history.
    if (existingCommittee.kind === PAST_KIND) {
      return res.status(409).json({ success: false, message: PAST_TERM_MESSAGE });
    }

    const committee = await Committee.findByIdAndDelete(req.params.id);
    if (!committee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }
    // Delete associated meetings
    await Meeting.deleteMany({ committeeId: committee._id });
    res.json({ success: true, message: 'Committee deleted' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t delete the committee. Please try again.');
  }
};

export const getCommitteeMeetings = async (req: AuthRequest, res: Response) => {
  try {
    const committee = await Committee.findById(req.params.id).select('tenantId');
    if (!committee) {
      return res.status(404).json({ success: false, message: "We couldn't find that committee. It may have been removed." });
    }
    if (!verifyTenantOwnership(req, res, committee.tenantId, 'Committee')) return;
    const meetings = await Meeting.find({ committeeId: req.params.id })
      .populate('attendance', 'name')
      .sort({ meetingDate: -1 });
    res.json({ success: true, data: meetings });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the committee meetings right now. Please try again.');
  }
};


/** Roles that only one person can hold at a time. */
const SINGLE_HOLDER_ROLES = ['president', 'secretary', 'treasurer'];

/** Earlier terms of the Mahallu committee. */
const PAST_KIND = 'mahallu_past';

const PAST_TERM_MESSAGE =
  'This is a previous Mahallu committee term. Edit or delete it from the Mahallu committee page.';

const DAY_MS = 24 * 60 * 60 * 1000;

const populateBearers = (query: any) =>
  query.populate('officeBearers.member', 'name phone familyName').populate('members', 'name');

type Bearer = { member?: string; memberName?: string; role: string };

/**
 * Checks the office bearers sent for a committee term and fills each one's memberName from the
 * member list. The current term needs a member for every role; a past term may instead name someone
 * who is not (or no longer) in the member list.
 */
const prepareOfficeBearers = async (
  raw: any[] | undefined,
  tenantId: any,
  { allowNameOnly }: { allowNameOnly: boolean }
): Promise<{ error: string } | { officeBearers: Bearer[]; memberIds: string[] }> => {
  const bearers: Bearer[] = (raw || []).map((b: any) => ({
    member: b?.member ? String(b.member) : undefined,
    memberName: typeof b?.memberName === 'string' ? b.memberName.trim() : undefined,
    role: String(b?.role ?? '').trim(),
  }));

  for (const role of SINGLE_HOLDER_ROLES) {
    if (bearers.filter((b) => b.role.toLowerCase() === role).length > 1) {
      return { error: `Only one person can be ${role.charAt(0).toUpperCase() + role.slice(1)}.` };
    }
  }

  const requestedIds = [...new Set(bearers.map((b) => b.member).filter(Boolean) as string[])];
  const found = requestedIds.length
    ? await Member.find({ _id: { $in: requestedIds }, tenantId }).select('name')
    : [];
  const names = new Map(found.map((m: any) => [String(m._id), m.name as string]));

  const officeBearers: Bearer[] = [];
  for (const b of bearers) {
    const name = b.member ? names.get(b.member) : undefined;
    if (b.member && name !== undefined) {
      officeBearers.push({ member: b.member, memberName: name, role: b.role });
    } else if (allowNameOnly && b.memberName) {
      // A typed name, or a member who has since been removed: keep the name only.
      officeBearers.push({ memberName: b.memberName, role: b.role });
    } else if (b.member) {
      return { error: 'Please choose members of this Mahallu only.' };
    } else {
      return { error: 'Please choose a member or type a name for every office bearer.' };
    }
  }

  const memberIds = [...new Set(officeBearers.map((b) => b.member).filter(Boolean) as string[])];
  return { officeBearers, memberIds };
};

const toDate = (value: any): Date | null => (value ? new Date(value) : null);

// GET /committees/mahallu — the tenant's governing committee, or null when not set up yet
export const getMahalluCommittee = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    const committee = await populateBearers(Committee.findOne({ tenantId: req.tenantId, kind: 'mahallu' }));
    res.json({ success: true, data: committee });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't load the Mahallu committee right now. Please try again.");
  }
};

// PUT /committees/mahallu — create or update the tenant's governing committee and its office bearers
export const saveMahalluCommittee = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    const { name, nameMl, description, termStartDate, termEndDate, status } = req.body;
    if (termStartDate && termEndDate && new Date(termEndDate) < new Date(termStartDate)) {
      return res.status(400).json({ success: false, message: 'The term end date must be after the start date.' });
    }

    const prepared = await prepareOfficeBearers(req.body.officeBearers, req.tenantId, { allowNameOnly: false });
    if ('error' in prepared) {
      return res.status(400).json({ success: false, message: prepared.error });
    }

    const update: any = {
      name: name?.trim() || 'Mahallu Committee',
      officeBearers: prepared.officeBearers,
      // Office bearers are the committee's members, so counts and meeting attendance stay in step.
      members: prepared.memberIds,
    };
    if (nameMl !== undefined) update.nameMl = nameMl;
    if (description !== undefined) update.description = description;
    if (status !== undefined) update.status = status;
    update.termStartDate = termStartDate || null;
    update.termEndDate = termEndDate || null;

    const committee = await populateBearers(
      Committee.findOneAndUpdate(
        { tenantId: req.tenantId, kind: 'mahallu' },
        { $set: update, $setOnInsert: { tenantId: req.tenantId, kind: 'mahallu' } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
      )
    );
    res.json({ success: true, data: committee, message: 'Mahallu committee saved' });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the Mahallu committee. Please try again.");
  }
};

/**
 * POST /committees/mahallu/new-term — the current committee becomes a past term (kept with its
 * meetings) and a new current committee starts, optionally with the same office bearers.
 */
export const startNewMahalluTerm = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    const tenantId = req.tenantId;
    const { name, nameMl, termStartDate, termEndDate, previousTermEndDate, copyOfficeBearers } = req.body;

    const current = await Committee.findOne({ tenantId, kind: 'mahallu' });
    if (!current) {
      return res.status(404).json({
        success: false,
        message: 'This Mahallu has no current committee yet. Save the committee first.',
      });
    }

    const newStart = new Date(termStartDate);
    const newEnd = toDate(termEndDate);
    if (newEnd && newEnd < newStart) {
      return res.status(400).json({ success: false, message: 'The new term must end after it starts.' });
    }

    // The outgoing term ends on the date given, else on its own end date if that is not after the new
    // start, else the day before the new term starts.
    let previousEnd = toDate(previousTermEndDate);
    if (!previousEnd) {
      previousEnd =
        current.termEndDate && current.termEndDate <= newStart
          ? current.termEndDate
          : new Date(newStart.getTime() - DAY_MS);
    }
    if (previousEnd > newStart) {
      return res.status(400).json({
        success: false,
        message: "The previous committee's term must end on or before the day the new term starts.",
      });
    }
    if (current.termStartDate && previousEnd < current.termStartDate) {
      return res.status(400).json({
        success: false,
        message: "The previous committee's term can't end before it started.",
      });
    }

    // Record each office bearer's name as it is today, so the past term still reads right later.
    const bearerIds = current.officeBearers.map((b) => b.member).filter(Boolean);
    const bearerNames = new Map(
      (bearerIds.length ? await Member.find({ _id: { $in: bearerIds }, tenantId }).select('name') : []).map(
        (m: any) => [String(m._id), m.name as string]
      )
    );
    const officeBearers = current.officeBearers.map((b) => ({
      member: b.member,
      memberName: (b.member && bearerNames.get(String(b.member))) || b.memberName,
      role: b.role,
    }));

    const copy = copyOfficeBearers !== false;
    const newId = new mongoose.Types.ObjectId();

    await runAtomic(
      async (session, comp) => {
        const archived = await Committee.updateOne(
          { _id: current._id, tenantId, kind: 'mahallu' },
          { $set: { kind: PAST_KIND, status: 'inactive', termEndDate: previousEnd, officeBearers } },
          { session }
        );
        if (archived.matchedCount !== 1) {
          throw Object.assign(new Error('Mahallu committee changed during new term'), { statusCode: 409 });
        }
        comp.push('archive current Mahallu committee', () =>
          Committee.updateOne(
            { _id: current._id },
            {
              $set: {
                kind: 'mahallu',
                status: current.status,
                termEndDate: current.termEndDate ?? null,
                officeBearers: current.officeBearers,
              },
            }
          )
        );

        await Committee.create(
          [
            {
              _id: newId,
              tenantId,
              kind: 'mahallu',
              name: name?.trim() || current.name || 'Mahallu Committee',
              nameMl: nameMl !== undefined ? nameMl : current.nameMl,
              termStartDate: newStart,
              termEndDate: newEnd,
              maxTermYears: current.maxTermYears,
              status: 'active',
              officeBearers: copy ? officeBearers : [],
              members: copy ? current.members : [],
            },
          ],
          { session }
        );
        comp.push('create new Mahallu committee', () => Committee.deleteOne({ _id: newId }));
      },
      {
        description: 'Mahallu committee new term',
        reconcile: { entity: 'Committee', entityId: current._id, tenantId: current.tenantId },
      }
    );

    const committee = await populateBearers(Committee.findById(newId));
    res.status(201).json({ success: true, data: committee, message: 'New committee term started' });
  } catch (error: any) {
    if (error?.statusCode === 409) {
      return res.status(409).json({
        success: false,
        message: 'The committee was changed by someone else just now. Please reload and try again.',
      });
    }
    sendFailure(res, error, "We couldn't start the new committee term. Please try again.");
  }
};

// GET /committees/mahallu/history — earlier terms, newest first, with how many meetings each held
export const getMahalluCommitteeHistory = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    const terms = await populateBearers(
      Committee.find({ tenantId: req.tenantId, kind: PAST_KIND }).sort({ termEndDate: -1, termStartDate: -1, createdAt: -1 })
    );
    const counts = terms.length
      ? await Meeting.aggregate([
          { $match: { committeeId: { $in: terms.map((t: any) => t._id) } } },
          { $group: { _id: '$committeeId', count: { $sum: 1 } } },
        ])
      : [];
    const byId = new Map(counts.map((c: any) => [String(c._id), c.count as number]));
    const data = terms.map((t: any) => ({ ...t.toJSON(), meetingCount: byId.get(String(t._id)) ?? 0 }));
    res.json({ success: true, data });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't load the previous committees right now. Please try again.");
  }
};

const pastTermFields = (body: any, prepared: { officeBearers: Bearer[]; memberIds: string[] }) => ({
  name: body.name?.trim() || 'Mahallu Committee',
  nameMl: body.nameMl ?? '',
  termStartDate: new Date(body.termStartDate),
  termEndDate: new Date(body.termEndDate),
  officeBearers: prepared.officeBearers,
  members: prepared.memberIds,
});

// POST /committees/mahallu/history — record an earlier committee by hand (e.g. from before using the app)
export const createPastMahalluCommittee = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    if (new Date(req.body.termEndDate) < new Date(req.body.termStartDate)) {
      return res.status(400).json({ success: false, message: 'The term end date must be after the start date.' });
    }
    const prepared = await prepareOfficeBearers(req.body.officeBearers, req.tenantId, { allowNameOnly: true });
    if ('error' in prepared) {
      return res.status(400).json({ success: false, message: prepared.error });
    }
    const created = await Committee.create({
      ...pastTermFields(req.body, prepared),
      tenantId: req.tenantId,
      kind: PAST_KIND,
      status: 'inactive',
    });
    const committee = await populateBearers(Committee.findById(created._id));
    res.status(201).json({ success: true, data: committee, message: 'Previous committee added' });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't add the previous committee. Please try again.");
  }
};

// PUT /committees/mahallu/history/:id — correct an earlier term
export const updatePastMahalluCommittee = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    if (new Date(req.body.termEndDate) < new Date(req.body.termStartDate)) {
      return res.status(400).json({ success: false, message: 'The term end date must be after the start date.' });
    }
    const prepared = await prepareOfficeBearers(req.body.officeBearers, req.tenantId, { allowNameOnly: true });
    if ('error' in prepared) {
      return res.status(400).json({ success: false, message: prepared.error });
    }
    const committee = await populateBearers(
      Committee.findOneAndUpdate(
        { _id: req.params.id, tenantId: req.tenantId, kind: PAST_KIND },
        { $set: pastTermFields(req.body, prepared) },
        { new: true, runValidators: true }
      )
    );
    if (!committee) {
      return res.status(404).json({ success: false, message: "We couldn't find that previous committee. It may have been removed." });
    }
    res.json({ success: true, data: committee, message: 'Previous committee saved' });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't save the previous committee. Please try again.");
  }
};

// DELETE /committees/mahallu/history/:id — remove a wrongly entered earlier term (not one with meetings)
export const deletePastMahalluCommittee = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }
    const term = await Committee.findOne({ _id: req.params.id, tenantId: req.tenantId, kind: PAST_KIND }).select('_id');
    if (!term) {
      return res.status(404).json({ success: false, message: "We couldn't find that previous committee. It may have been removed." });
    }
    const meetings = await Meeting.countDocuments({ committeeId: term._id });
    if (meetings > 0) {
      return res.status(409).json({
        success: false,
        message: `This committee has ${meetings} meeting${meetings === 1 ? '' : 's'} on record, so it can't be deleted. Edit it instead.`,
      });
    }
    await Committee.deleteOne({ _id: term._id, tenantId: req.tenantId, kind: PAST_KIND });
    res.json({ success: true, message: 'Previous committee deleted' });
  } catch (error: any) {
    sendFailure(res, error, "We couldn't delete the previous committee. Please try again.");
  }
};
