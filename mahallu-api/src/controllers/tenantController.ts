import { Request, Response } from 'express';
import Tenant from '../models/Tenant';
import DemoRequest from '../models/DemoRequest';
import User from '../models/User';
import { AuthRequest } from '../middleware/authMiddleware';
import { getPaginationParams, createPaginationResponse } from '../utils/pagination';
import { defaultFeaturesFor } from '../config/moduleFeatures';

import { sendFailure } from '../utils/userMessages';
import { invalidateTenantStatus } from '../services/tenantStatusService';
import { regexLiteral } from '../utils/queryGuard';

/** Accounts whose password sign-in stops at the OTP step (a family head's never does, see login). */
const TWO_FACTOR_ON = { twoFactorEnabled: true, role: { $ne: 'member' } };

export const getAllTenants = async (req: AuthRequest, res: Response) => {
  try {
    const { status, search, type, twoFactor } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query: any = {};

    if (status) query.status = status;
    if (type) query.type = type;
    if (twoFactor === 'enabled') {
      query._id = { $in: await User.distinct('tenantId', { ...TWO_FACTOR_ON, tenantId: { $ne: null } }) };
    }
    if (search) {
      query.$or = [
        { name: { $regex: regexLiteral(search), $options: 'i' } },
        { code: { $regex: regexLiteral(search), $options: 'i' } },
        { location: { $regex: regexLiteral(search), $options: 'i' } },
      ];
    }

    const [tenants, total] = await Promise.all([
      Tenant.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Tenant.countDocuments(query),
    ]);

    // Get user counts per tenant
    const tenantIds = tenants.map((t) => t._id);
    const [userCounts, twoFactorCounts] = await Promise.all([
      User.aggregate([
        { $match: { tenantId: { $in: tenantIds } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } },
      ]),
      User.aggregate([
        { $match: { ...TWO_FACTOR_ON, tenantId: { $in: tenantIds } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } },
      ]),
    ]);
    const userCountMap = new Map(userCounts.map((uc: any) => [uc._id.toString(), uc.count]));
    const twoFactorCountMap = new Map(twoFactorCounts.map((uc: any) => [uc._id.toString(), uc.count]));

    const tenantsWithCounts = tenants.map((t) => ({
      ...t.toObject(),
      userCount: userCountMap.get(t._id.toString()) || 0,
      twoFactorCount: twoFactorCountMap.get(t._id.toString()) || 0,
    }));

    res.json(createPaginationResponse(tenantsWithCounts, total, page, limit));
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the Mahallus right now. Please try again.');
  }
};

export const getTenantById = async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }
    if (!req.isSuperAdmin && req.tenantId?.toString() !== tenant._id.toString()) {
      return res.status(403).json({ success: false, message: "You don't have permission to do this. Please contact your Mahallu admin." });
    }
    res.json({ success: true, data: tenant });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the Mahallu right now. Please try again.');
  }
};

export const createTenant = async (req: AuthRequest, res: Response) => {
  try {
    // `demoRequestId` links the new Mahallu to the accepted request it came from; it is not a tenant field.
    const { demoRequestId, ...tenantData } = req.body;

    // Codes are stored exactly as typed, but one that differs from an existing code only in
    // letter case still counts as taken.
    const existingTenant = await Tenant.findOne({
      code: { $regex: `^${regexLiteral(tenantData.code)}$`, $options: 'i' },
    });
    if (existingTenant) {
      return res.status(400).json({
        success: false,
        message: 'A Mahallu with this code already exists. Please use a different code.',
      });
    }

    // Classification seeds the default module feature set (spec 3); admins can toggle after.
    const settings = { ...(tenantData.settings || {}) };
    // Number formats are set only through /api/numbering, which checks them.
    delete settings.numbering;
    if (!settings.features || Object.keys(settings.features).length === 0) {
      settings.features = defaultFeaturesFor(tenantData.classification);
    }

    const tenant = new Tenant({
      ...tenantData,
      settings,
    });

    if (demoRequestId) {
      // Claim the request before saving, so a retry or a second admin cannot create a second
      // Mahallu from it. The claim is handed back if the Mahallu then fails to save.
      const claimed = await DemoRequest.findOneAndUpdate(
        { _id: demoRequestId, status: 'accepted', tenantId: { $exists: false } },
        { $set: { tenantId: tenant._id } },
        { new: true }
      );
      if (!claimed) {
        const request = await DemoRequest.findById(demoRequestId);
        if (!request) {
          return res.status(404).json({ success: false, message: "We couldn't find that request. It may have been removed." });
        }
        return res.status(409).json({
          success: false,
          message: request.tenantId
            ? 'A Mahallu has already been created from this request.'
            : 'Only an accepted request can be turned into a Mahallu. Please accept it first.',
        });
      }
      try {
        await tenant.save();
      } catch (error) {
        await DemoRequest.updateOne({ _id: demoRequestId, tenantId: tenant._id }, { $unset: { tenantId: 1 } });
        throw error;
      }
    } else {
      await tenant.save();
    }

    res.status(201).json({ success: true, data: tenant });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t save the Mahallu. Please try again.');
  }
};

const PLATFORM_ONLY_TENANT_FIELDS = ['status', 'subscription', 'type', 'classification', 'code'];

export const updateTenant = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.isSuperAdmin && req.tenantId?.toString() !== req.params.id) {
      return res.status(403).json({ success: false, message: "You don't have permission to do this. Please contact your Mahallu admin." });
    }
    // Handle nested settings update properly
    const updateData = { ...req.body };

    // A Mahallu may maintain its own profile and settings; plan, status, type/classification,
    // its code and the module switches (settings.features) belong to the platform. Without
    // this a survey worker could suspend their own Mahallu or switch on paid modules.
    if (!req.isSuperAdmin) {
      if (req.user?.role !== 'mahall') {
        return res.status(403).json({ success: false, message: "You don't have permission to do this. Please contact your Mahallu admin." });
      }
      for (const field of PLATFORM_ONLY_TENANT_FIELDS) delete updateData[field];
      if (updateData.settings && typeof updateData.settings === 'object') {
        const { features: _features, ...ownSettings } = updateData.settings;
        updateData.settings = ownSettings;
      }
    }

    // Changing classification re-seeds the default feature set, unless the caller
    // sent an explicit features map in the same request.
    if (updateData.classification && !updateData.settings?.features) {
      const current = await Tenant.findById(req.params.id).select('classification settings');
      if (current && current.classification !== updateData.classification) {
        updateData.settings = {
          ...(updateData.settings || {}),
          features: defaultFeaturesFor(updateData.classification),
        };
      }
    }

    // Number formats are changed only through /api/numbering, which checks them. A settings save
    // re-sends the settings it loaded, so its copy of them is ignored and the stored one is kept.
    if (updateData.settings && typeof updateData.settings === 'object') {
      const { numbering: _numbering, ...rest } = updateData.settings;
      updateData.settings = rest;
    }

    // If settings is being updated, ensure it's merged correctly
    if (updateData.settings) {
      const existingTenant = await Tenant.findById(req.params.id);
      if (existingTenant) {
        // Convert entire tenant to plain object to access nested settings
        const plainTenant = existingTenant.toObject();
        const existingSettings = plainTenant.settings || {};
        
        updateData.settings = {
          ...existingSettings,
          ...updateData.settings,
          // Ensure arrays are properly replaced, not merged
          educationOptions: updateData.settings.educationOptions || existingSettings.educationOptions,
        };
      }
    }
    
    const tenant = await Tenant.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }

    res.json({ success: true, data: tenant });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the Mahallu. Please try again.');
  }
};

export const deleteTenant = async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await Tenant.findByIdAndDelete(req.params.id);
    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }
    invalidateTenantStatus(req.params.id);

    // Optionally: Delete all related data or mark as deleted
    res.json({ success: true, message: 'Mahallu deleted' });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t delete the Mahallu. Please try again.');
  }
};

export const getTenantStats = async (req: AuthRequest, res: Response) => {
  try {
    const tenantId = req.params.id;
    if (!req.isSuperAdmin && req.tenantId?.toString() !== tenantId) {
      return res.status(403).json({ success: false, message: "You don't have permission to do this. Please contact your Mahallu admin." });
    }
    
    // Get statistics for the tenant
    const [users, families, members] = await Promise.all([
      User.countDocuments({ tenantId }),
      require('../models/Family').default.countDocuments({ tenantId }),
      require('../models/Member').default.countDocuments({ tenantId }),
    ]);

    res.json({
      success: true,
      data: {
        users,
        families,
        members,
      },
    });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the Mahallu statistics right now. Please try again.');
  }
};

export const suspendTenant = async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await Tenant.findByIdAndUpdate(
      req.params.id,
      { status: 'suspended' },
      { new: true }
    );

    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }

    // authMiddleware caches tenant status briefly; make the suspension effective immediately here.
    invalidateTenantStatus(req.params.id);

    res.json({ success: true, data: tenant });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the Mahallu. Please try again.');
  }
};

/**
 * Super admin override: turn two-factor off for every account of one Mahallu, so a Mahallu whose
 * OTP cannot be delivered is not locked out. Sessions are left alone, as in the self-service toggle.
 */
export const disableTenantTwoFactor = async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await Tenant.findById(req.params.id).select('_id');
    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }

    const result = await User.updateMany(
      { tenantId: tenant._id, twoFactorEnabled: true },
      { $set: { twoFactorEnabled: false } }
    );

    res.json({ success: true, data: { disabled: result.modifiedCount } });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the Mahallu. Please try again.');
  }
};

export const activateTenant = async (req: AuthRequest, res: Response) => {
  try {
    const tenant = await Tenant.findByIdAndUpdate(
      req.params.id,
      { status: 'active' },
      { new: true }
    );

    if (!tenant) {
      return res.status(404).json({ success: false, message: "We couldn't find that Mahallu. It may have been removed." });
    }

    invalidateTenantStatus(req.params.id);

    res.json({ success: true, data: tenant });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the Mahallu. Please try again.');
  }
};

