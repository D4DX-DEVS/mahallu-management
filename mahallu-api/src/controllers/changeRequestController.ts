import { Response } from 'express';
import ChangeRequest from '../models/ChangeRequest';
import Member from '../models/Member';
import Family from '../models/Family';
import { verifyAndConsumeOtp } from '../services/otpService';
import { syncHeadLogin } from '../services/familyHeadLogin';
import { AuthRequest } from '../middleware/authMiddleware';
import { getPaginationParams, createPaginationResponse } from '../utils/pagination';

import Notification from '../models/Notification';
import User from '../models/User';
import { sendPushToUsers } from '../services/oneSignalService';
import { sendFailure } from '../utils/userMessages';
import { deliveryPhone } from '../utils/phone';
import { normalizePhone, phoneMessage } from '../shared/phoneNumber';

// Only these fields may be changed through self-service.
// Eligibility / financial / workflow fields stay admin-only.
const MEMBER_EDITABLE_FIELDS = [
  'name', 'phone', 'education', 'occupation', 'maritalStatus', 'bloodGroup', 'age', 'relationship',
];
const FAMILY_EDITABLE_FIELDS = [
  'contactNo', 'wardNumber', 'houseNo', 'area', 'place', 'houseName',
];

const isAdmin = (req: AuthRequest): boolean =>
  req.isSuperAdmin === true || req.user?.role === 'mahall';

// Tells the Mahallu admins a request is waiting. Best effort: the request is already saved, so a
// failure here is logged and never fails the member's submit.
const notifyAdmins = async (tenantId: unknown, memberName: string | undefined, targetType: string) => {
  try {
    const admins = await User.find({ tenantId, role: 'mahall', status: 'active' }).select('_id oneSignalPlayerId');
    if (admins.length === 0) return;
    const title = 'New change request';
    const message = `${memberName || 'A member'} asked to change ${targetType === 'family' ? 'their house details' : 'a member record'}. Review it under Registrations > Change requests.`;
    const note = await Notification.create({
      tenantId,
      recipientType: 'user',
      recipientIds: admins.map((a) => a._id),
      title,
      message,
      type: 'info',
      pushStatus: 'pending',
    });
    const result = await sendPushToUsers(admins as any[], {
      title,
      message,
      data: { type: 'notification', notificationId: String(note._id), notificationType: 'info' },
    });
    await Notification.updateOne(
      { _id: note._id },
      { $set: { pushStatus: result.status, pushIds: result.ids, pushRecipients: result.recipients, pushError: result.error, pushedAt: new Date() } }
    );
  } catch (err: any) {
    console.error('[ChangeRequest] Could not notify admins:', err?.message);
  }
};

// POST /api/change-requests — member requests changes to own record / own family (head)
export const createChangeRequest = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.memberId) {
      return res.status(403).json({ success: false, message: 'This is available to member accounts only.' });
    }

    const member = await Member.findById(req.user.memberId);
    if (!member) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }

    const { targetType, targetId, changes } = req.body;
    if (!['member', 'family'].includes(targetType) || !targetId || !Array.isArray(changes) || changes.length === 0) {
      return res.status(400).json({ success: false, message: 'Please choose what to change and enter the new details.' });
    }

    // Authorization: self, or family head over own family and its members
    let target: any = null;
    if (targetType === 'member') {
      target = await Member.findOne({ _id: targetId, tenantId: member.tenantId });
      if (!target) {
        return res.status(404).json({ success: false, message: "We couldn't find that target member. It may have been removed." });
      }
      const isSelf = String(target._id) === String(member._id);
      const isHeadOfFamily = member.isFamilyHead === true && String(target.familyId) === String(member.familyId);
      if (!isSelf && !isHeadOfFamily) {
        return res.status(403).json({ success: false, message: 'You can request changes only for yourself or your own family members.' });
      }
    } else {
      if (member.isFamilyHead !== true || String(targetId) !== String(member.familyId)) {
        return res.status(403).json({ success: false, message: 'Only the family head can request changes to family details.' });
      }
      target = await Family.findOne({ _id: targetId, tenantId: member.tenantId });
      if (!target) {
        return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
      }
    }

    const editable = targetType === 'member' ? MEMBER_EDITABLE_FIELDS : FAMILY_EDITABLE_FIELDS;
    const invalid = changes.filter((c: any) => !c?.field || !editable.includes(c.field) || c.newValue === undefined);
    if (invalid.length > 0) {
      return res.status(400).json({
        success: false,
        message: `These details can't be changed here: ${invalid.map((c: any) => c?.field).join(', ')}. Please contact your Mahallu admin.`,
      });
    }

    // Phone is an account-access field: prove ownership of the NEW number via OTP before queueing
    const phoneChange = changes.find((c: any) => c.field === 'phone');
    if (phoneChange) {
      const { phoneOtp } = req.body;
      if (!phoneOtp) {
        return res.status(400).json({
          success: false,
          message: 'Please request an OTP on the new phone number first, then enter it here.',
          code: 'PHONE_OTP_REQUIRED',
        });
      }
      const newPhone = normalizePhone(phoneChange.newValue);
      if (!newPhone) {
        return res.status(400).json({ success: false, message: phoneMessage(phoneChange.newValue) });
      }
      // Approval copies the value onto the member, and a head signs in with it.
      phoneChange.newValue = newPhone;
      // Same atomic, attempt-limited check as sign-in: this endpoint used to accept unlimited guesses
      // at the 6-digit code for as long as it was valid.
      const otpCheck = await verifyAndConsumeOtp(deliveryPhone(newPhone)!, String(phoneOtp));
      if (otpCheck === 'locked') {
        return res.status(429).json({ success: false, message: 'Too many incorrect attempts. Please request a new OTP for the new phone number.' });
      }
      if (otpCheck !== 'ok') {
        return res.status(400).json({ success: false, message: 'That OTP is incorrect or has expired. Please request a new one for the new phone number.' });
      }
    }

    const changeRequest = await ChangeRequest.create({
      tenantId: member.tenantId,
      targetType,
      targetId,
      requestedByMemberId: member._id,
      changes: changes.map((c: any) => ({
        field: c.field,
        oldValue: target[c.field] !== undefined && target[c.field] !== null ? String(target[c.field]) : undefined,
        newValue: String(c.newValue),
      })),
      status: 'pending',
      ...(typeof req.body.remarks === 'string' && req.body.remarks.trim() ? { remarks: req.body.remarks.trim() } : {}),
    });

    await notifyAdmins(member.tenantId, member.name, targetType);

    res.status(201).json({ success: true, data: changeRequest, message: 'Change request submitted for verification' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t save the change request. Please try again.');
  }
};

// PUT /api/change-requests/:id — member edits own pending change request
export const updateChangeRequest = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.memberId) {
      return res.status(403).json({ success: false, message: 'This is available to member accounts only.' });
    }

    const { field, newValue } = req.body;
    if (!field || newValue === undefined) {
      return res.status(400).json({ success: false, message: 'Please choose what to change and enter the new value.' });
    }

    const changeRequest = await ChangeRequest.findOne({
      _id: req.params.id,
      requestedByMemberId: req.user.memberId,
      status: 'pending',
    });
    if (!changeRequest) {
      return res.status(404).json({ success: false, message: "We couldn't find a change request that can be edited." });
    }

    const editable = changeRequest.targetType === 'member' ? MEMBER_EDITABLE_FIELDS : FAMILY_EDITABLE_FIELDS;
    if (field === 'phone' || !editable.includes(field)) {
      return res.status(400).json({ success: false, message: `"${field}" can't be changed here. Please contact your Mahallu admin.` });
    }

    const Model: any = changeRequest.targetType === 'member' ? Member : Family;
    const target = await Model.findOne({ _id: changeRequest.targetId, tenantId: changeRequest.tenantId });
    if (!target) {
      return res.status(404).json({ success: false, message: 'That record no longer exists. It may have been removed.' });
    }

    changeRequest.changes = [
      {
        field,
        oldValue: target[field] !== undefined && target[field] !== null ? String(target[field]) : undefined,
        newValue: String(newValue),
      },
    ] as any;
    await changeRequest.save();

    res.json({ success: true, data: changeRequest, message: 'Change request updated' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the change request. Please try again.');
  }
};

// DELETE /api/change-requests/:id — member cancels own pending change request
export const deleteChangeRequest = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.memberId) {
      return res.status(403).json({ success: false, message: 'This is available to member accounts only.' });
    }

    const changeRequest = await ChangeRequest.findOneAndDelete({
      _id: req.params.id,
      requestedByMemberId: req.user.memberId,
      status: 'pending',
    });
    if (!changeRequest) {
      return res.status(404).json({ success: false, message: "We couldn't find a pending change request." });
    }

    res.json({ success: true, message: 'Change request deleted' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t delete the change request. Please try again.');
  }
};

// GET /api/change-requests — admin: queue (filter by status); member: own requests
export const listChangeRequests = async (req: AuthRequest, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationParams(req);
    const query: any = { tenantId: req.tenantId };

    if (isAdmin(req)) {
      if (req.query.status) query.status = req.query.status;
      if (req.query.targetType) query.targetType = req.query.targetType;
    } else if (req.user?.memberId) {
      query.requestedByMemberId = req.user.memberId;
    } else {
      return res.status(403).json({ success: false, message: "You don't have permission to do this. Please contact your Mahallu admin." });
    }

    const [requests, total] = await Promise.all([
      ChangeRequest.find(query)
        .populate('requestedByMemberId', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      ChangeRequest.countDocuments(query),
    ]);

    res.json(createPaginationResponse(requests, total, page, limit));
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the change requests right now. Please try again.');
  }
};

// PUT /api/change-requests/:id/review — admin approves (applies changes) or rejects
export const reviewChangeRequest = async (req: AuthRequest, res: Response) => {
  try {
    const { status, remarks } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Please choose either approve or reject.' });
    }

    const changeRequest = await ChangeRequest.findOne({
      _id: req.params.id,
      tenantId: req.tenantId,
      status: 'pending',
    });
    if (!changeRequest) {
      return res.status(404).json({ success: false, message: "We couldn't find a pending change request." });
    }

    if (status === 'approved') {
      const Model: any = changeRequest.targetType === 'member' ? Member : Family;
      const target = await Model.findOne({ _id: changeRequest.targetId, tenantId: changeRequest.tenantId });
      if (!target) {
        return res.status(404).json({ success: false, message: 'That record no longer exists. It may have been removed.' });
      }
      changeRequest.changes.forEach((c) => {
        (target as any)[c.field] = c.newValue;
      });
      await target.save();
      // A family head signs in with their phone number: an approved change reaches their sign-in too.
      if (changeRequest.targetType === 'member') await syncHeadLogin(target);
    }

    changeRequest.status = status;
    changeRequest.reviewedBy = req.user?.name;
    changeRequest.reviewedAt = new Date();
    if (remarks) changeRequest.remarks = remarks;
    await changeRequest.save();

    res.json({ success: true, data: changeRequest, message: `Change request ${status}` });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the change request. Please try again.');
  }
};
