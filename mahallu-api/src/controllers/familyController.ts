import { Response } from 'express';
import Family from '../models/Family';
import Member from '../models/Member';
import { AuthRequest } from '../middleware/authMiddleware';
import { getPaginationParams, createPaginationResponse } from '../utils/pagination';
import mongoose from 'mongoose';

import { sendFailure } from '../utils/userMessages';
import { regexLiteral } from '../utils/queryGuard';
import { verifyTenantOwnership, checkTenantOwnership } from '../utils/tenantCheck';
import { refBelongsToTenant, stripImmutable } from '../utils/sanitizeUpdate';
import { isValidId, MSG, tenantFilterFor } from '../utils/scope';
import { createWithNumber, reserveNumbers } from '../services/numberingService';
import Cluster from '../models/Cluster';
import { RowError, cellText, loadChoiceCheck } from '../utils/importRows';
import { ensureVarisangyaGrades } from '../services/varisangyaGrades';

/** The Mahallu a new family is written into: the caller's own; only a super admin may name one in the body. */
const writeTenantOf = (req: AuthRequest): string | undefined => {
  const raw = req.isSuperAdmin ? req.tenantId || req.body?.tenantId : req.tenantId;
  const text = typeof raw === 'string' ? raw : raw ? String(raw) : '';
  return isValidId(text) ? text : undefined;
};

/** Only these decide whether a family is approved; a survey or institute user registers and edits families. */
const canApproveFamilies = (req: AuthRequest): boolean => req.isSuperAdmin === true || req.user?.role === 'mahall';

export const getAllFamilies = async (req: AuthRequest, res: Response) => {
  try {
    const { status, search, area, sortBy, tenantId } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query: any = {};

    // Tenant filter from the server-derived identity (a super admin with no Mahallu picked sees all);
    // a non-super user with no Mahallu is refused instead of being given an unscoped query.
    const scopeFilter = tenantFilterFor(req, res);
    if (!scopeFilter) return;
    Object.assign(query, scopeFilter);

    // One status, or several separated by commas (the approval page asks for pending,unapproved).
    if (status) query.status = { $in: String(status).split(',') };
    if (area) query.area = area;
    if (search) {
      query.$or = [
        { houseName: { $regex: regexLiteral(search), $options: 'i' } },
        { mahallId: { $regex: regexLiteral(search), $options: 'i' } },
        { contactNo: { $regex: regexLiteral(search), $options: 'i' } },
      ];
    }

    const sort: any = {};
    if (sortBy === 'mahallId') sort.mahallId = 1;
    else sort.createdAt = -1;
    // Imported families share one createdAt: without a tie-break, pages repeat some and skip others.
    sort._id = -1;

    const [families, total] = await Promise.all([
      Family.find(query)
        // Live members only. isDead is the reliable signal - status isn't
        // consistently set on older records, so don't filter on it here.
        .populate({ path: 'members', select: '_id', match: { isDead: { $ne: true } } })
        .sort(sort)
        .skip(skip)
        .limit(limit),
      Family.countDocuments(query),
    ]);

    res.json(createPaginationResponse(families, total, page, limit));
  } catch (error: any) {
    console.error('Error fetching families:', error);
    sendFailure(res, error, 'We couldn\'t load the families right now. Please try again.');
  }
};

export const getFamilyById = async (req: AuthRequest, res: Response) => {
  try {
    const family = await Family.findById(req.params.id);
    if (!family) {
      return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
    }

    // Fails closed: a non-super caller with no Mahallu is refused too.
    if (!checkTenantOwnership(req, family.tenantId, 'Family')) {
      return res.status(403).json({
        success: false,
        message: "This family belongs to another Mahallu, so you can't view it.",
      });
    }

    res.json({ success: true, data: family });
  } catch (error: any) {
    console.error('Error fetching family:', error);
    sendFailure(res, error, 'We couldn\'t load the family right now. Please try again.');
  }
};

export const createFamily = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = writeTenantOf(req);
    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Please select a Mahallu before continuing.',
      });
    }

    if (req.body.clusterId && !isValidId(req.body.clusterId)) {
      return res.status(400).json({ success: false, message: MSG.badId });
    }
    if (req.body.clusterId && !(await refBelongsToTenant(Cluster, req.body.clusterId, tenantId))) {
      return res.status(404).json({ success: false, message: "We couldn't find that cluster in this Mahallu." });
    }

    // Auto-generate mahallId (Family ID) in the Mahallu's family id format (FID{number} by default) from
    // the atomic per-Mahallu counter, so concurrent creates (and deletes) can never be handed the same
    // number. If the database still reports the id as taken (unique index on tenantId + mahallId), the
    // next number is used.
    // A family the Mahallu admin enters needs no second approval (the Excel import works the same way).
    // One registered by a survey or institute user waits for the admin, whatever the request says.
    const status = canApproveFamilies(req) ? req.body.status || 'approved' : 'pending';

    const family = await createWithNumber('family_id', tenantId, async (mahallId) => {
      const doc = new Family({ ...stripImmutable(req.body), status, tenantId, mahallId });
      await doc.save();
      return doc;
    });
    res.status(201).json({ success: true, data: family });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t save the family. Please try again.');
  }
};

export const updateFamily = async (req: AuthRequest, res: Response) => {
  try {
    const existingFamily = await Family.findById(req.params.id);
    if (!existingFamily) {
      return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
    }

    if (!verifyTenantOwnership(req, res, existingFamily.tenantId, 'Family')) {
      return;
    }

    // A tenant admin's update must stay inside their own tenant regardless of
    // what the request body sends — updateFamily previously trusted req.body
    // wholesale, which is how a cross-tenant update could also re-parent the
    // record into the attacker's tenant.
    const { tenantId: _ignoredTenantId, ...updateData } = req.body;
    if (req.isSuperAdmin && req.body.tenantId) {
      updateData.tenantId = req.body.tenantId;
    }

    // An edit that sends the current status back is fine; changing it is the admin's decision.
    if (updateData.status !== undefined && !canApproveFamilies(req)) {
      if (updateData.status !== (existingFamily.status || 'pending')) {
        return res.status(403).json({ success: false, message: 'Only the Mahallu admin can approve a family or change its status.' });
      }
      delete updateData.status;
    }

    // A cluster link must stay inside the family's own Mahallu.
    if (updateData.clusterId) {
      if (!isValidId(updateData.clusterId)) {
        return res.status(400).json({ success: false, message: MSG.badId });
      }
      if (!(await refBelongsToTenant(Cluster, updateData.clusterId, String(existingFamily.tenantId)))) {
        return res.status(404).json({ success: false, message: "We couldn't find that cluster in this Mahallu." });
      }
    }

    const family = await Family.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );
    if (!family) {
      return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
    }
    res.json({ success: true, data: family });
  } catch (error: any) {
    console.error('Error updating family:', error);
    sendFailure(res, error, 'We couldn\'t update the family. Please try again.');
  }
};

export const deleteFamily = async (req: AuthRequest, res: Response) => {
  try {
    const existingFamily = await Family.findById(req.params.id);
    if (!existingFamily) {
      return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
    }

    if (!verifyTenantOwnership(req, res, existingFamily.tenantId, 'Family')) {
      return;
    }

    await Family.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Family deleted' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t delete the family. Please try again.');
  }
};

export const getFamilyStats = async (req: AuthRequest, res: Response) => {
  try {
    const { tenantId: queryTenantId } = req.query;
    const query: any = { status: { $ne: 'deleted' }, isDead: { $ne: true } };

    const scopeFilter = tenantFilterFor(req, res);
    if (!scopeFilter) return;
    Object.assign(query, scopeFilter);

    const [totalMembers, maleCount, femaleCount] = await Promise.all([
      Member.countDocuments(query),
      Member.countDocuments({ ...query, gender: 'male' }),
      Member.countDocuments({ ...query, gender: 'female' }),
    ]);

    res.json({ success: true, data: { totalMembers, maleCount, femaleCount } });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the family statistics right now. Please try again.');
  }
};

const FAMILY_IMPORT_CHOICES = {
  economicStatus: { category: 'economic_status', label: 'economic status' },
  housingType: { category: 'housing_type', label: 'housing type' },
};
const WELFARE_STATUSES = ['none', 'receiving', 'applied', 'needs_review'];

/**
 * Bulk import families (the Excel/CSV file is parsed client-side into a JSON array). Max 500 rows; nothing is
 * saved when any row is refused. With `dryRun: true` the rows are only checked.
 *
 * A varisangya grade the Mahallu has not set up yet is added to its settings. A file too long for one request
 * sends the grades of all its rows as `varisangyaGrades` with each part, so that they are added in one serial order.
 */
export const bulkImportFamilies = async (req: AuthRequest, res: Response) => {
  try {
    const { families } = req.body;
    if (!Array.isArray(families) || families.length === 0) {
      return res.status(400).json({ success: false, message: 'Please add at least one family.' });
    }
    if (families.length > 500) {
      return res.status(400).json({ success: false, message: 'You can import up to 500 families at a time. Please split the file.' });
    }

    const errors: RowError[] = [];
    const docs: any[] = [];

    const tenantId = writeTenantOf(req);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Please select a Mahallu before continuing.' });
    }

    const invalidChoice = await loadChoiceCheck(families, FAMILY_IMPORT_CHOICES);

    families.forEach((f: any, i: number) => {
      if (!f.houseName || typeof f.houseName !== 'string' || !f.houseName.trim()) {
        errors.push({ row: i + 1, message: 'Please enter the house name.' });
        return;
      }
      const badChoice = invalidChoice(f);
      if (badChoice) {
        errors.push({ row: i + 1, message: `Please choose a valid ${badChoice}.` });
        return;
      }
      const welfareStatus = cellText(f.welfareStatus);
      if (welfareStatus && !WELFARE_STATUSES.includes(welfareStatus)) {
        errors.push({ row: i + 1, message: 'Please choose a valid welfare status.' });
        return;
      }

      docs.push({
        houseName: f.houseName.trim(),
        houseNameMl: f.houseNameMl || f.house_name_ml || undefined,
        familyHead: f.familyHead || f.family_head || undefined,
        familyHeadMl: f.familyHeadMl || f.family_head_ml || undefined,
        contactNo: f.contactNo || f.contact_no || undefined,
        area: f.area || undefined,
        areaMl: f.areaMl || f.area_ml || undefined,
        place: f.place || undefined,
        placeMl: f.placeMl || f.place_ml || undefined,
        varisangyaGrade: cellText(f.varisangyaGrade || f.varisangyaGrade_grade),
        houseNo: cellText(f.houseNo),
        wardNumber: cellText(f.wardNumber),
        economicStatus: cellText(f.economicStatus),
        welfareStatus,
        housingType: cellText(f.housingType),
        specialRequirements: cellText(f.specialRequirements),
        tenantId,
        status: 'approved',
      });
    });

    if (errors.length) {
      return res.status(400).json({ success: false, message: 'Some details are missing or incorrect. Please check the form and try again.', errors });
    }

    if (req.body.dryRun === true) return res.json({ success: true, data: { imported: 0 } });

    const usedGrades: string[] = docs.map((doc) => doc.varisangyaGrade).filter(Boolean);
    if (usedGrades.length > 0) {
      const gradeName = await ensureVarisangyaGrades(tenantId, [...(req.body.varisangyaGrades ?? []), ...usedGrades]);
      docs.forEach((doc) => { if (doc.varisangyaGrade) doc.varisangyaGrade = gradeName(doc.varisangyaGrade); });
    }

    // Reserve one block of consecutive ids from the atomic counter (after validation, so a rejected
    // file burns no numbers). A block that overlaps an id already in use is discarded for a new one.
    const ids = await reserveNumbers('family_id', tenantId, docs.length);
    docs.forEach((doc, i) => { doc.mahallId = ids[i]; });

    const created = await Family.insertMany(docs);
    res.status(201).json({ success: true, data: { imported: created.length } });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t import the families. Please try again.', 400);
  }
};

