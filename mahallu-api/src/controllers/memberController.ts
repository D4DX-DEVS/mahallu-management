import { Request, Response } from 'express';
import Member from '../models/Member';
import Family from '../models/Family';
import User from '../models/User';
import bcrypt from 'bcryptjs';
import { HEAD_PHONE_REQUIRED, syncHeadLogin } from '../services/familyHeadLogin';
import { AuthRequest } from '../middleware/authMiddleware';
import { getPaginationParams, createPaginationResponse } from '../utils/pagination';
import { verifyTenantOwnership } from '../utils/tenantCheck';
import { refBelongsToTenant } from '../utils/sanitizeUpdate';
import { calculateAge, isFutureDate, parseDateOnly } from '../utils/age';
import { sendFailure } from '../utils/userMessages';
import { regexLiteral } from '../utils/queryGuard';
import { isValidId, MSG, tenantFilterFor } from '../utils/scope';
import { createWithSequence, maxNumericSuffix, reserveBlock } from '../utils/idCounter';
import { RowError, cellText, cellYesNo, loadChoiceCheck } from '../utils/importRows';
import { isStoredPhone, phoneMessage } from '../shared/phoneNumber';

const BLOOD_GROUPS = ['A +ve', 'A -ve', 'B +ve', 'B -ve', 'AB +ve', 'AB -ve', 'O +ve', 'O -ve'];

/** Counter key for member ids: one sequence per family (ids read FID12-1, FID12-2 ...), per Mahallu. */
export const memberKey = (tenantId: string, familyId: unknown) => `member:${tenantId}:${String(familyId)}`;

/**
 * First use of a family's counter starts after the highest number already used in it, and never
 * below the number of members the family has (the old "count + 1" rule), so nothing is reissued.
 */
export const memberSeed = (tenantId: string, family: { _id: unknown; mahallId?: string }) => async () => {
  const [count, max] = await Promise.all([
    Member.countDocuments({ familyId: family._id }),
    maxNumericSuffix(
      Member,
      { tenantId, familyId: family._id },
      'mahallId',
      new RegExp(`^${regexLiteral(family.mahallId)}-(\\d+)$`)
    ),
  ]);
  return Math.max(count, max);
};

/** The Mahallu a new member is written into: the caller's own; only a super admin may name one in the body. */
const writeTenantOf = (req: AuthRequest): string | undefined => {
  const raw = req.isSuperAdmin ? req.tenantId || req.body?.tenantId : req.tenantId;
  const text = typeof raw === 'string' ? raw : raw ? String(raw) : '';
  return isValidId(text) ? text : undefined;
};

/**
 * Keeps the conditional companion fields honest: a relationship that is no
 * longer 'other' and a health status back to 'healthy' must not keep dragging
 * their old free-text along, and a supplied date of birth wins over any age
 * the client sent. Only touches keys the payload actually carries, so partial
 * updates stay partial.
 */
const normalizeMemberFields = (data: Record<string, any>) => {
  // A person's own varisangya is set only through /collectibles/personal-plans (validated there).
  delete data.personalVarisangya;
  if ('relationship' in data && data.relationship !== 'other') {
    data.relationshipOther = '';
  }
  if ('healthStatus' in data && (!data.healthStatus || data.healthStatus === 'healthy')) {
    data.healthNotes = '';
  }
  if (data.dateOfBirth) {
    const derived = calculateAge(data.dateOfBirth);
    if (derived !== undefined) data.age = derived;
  }
  return data;
};

export const getAllMembers = async (req: AuthRequest, res: Response) => {
  try {
    const { familyId, search, gender, sortBy, tenantId, status } = req.query;
    const { page, limit, skip } = getPaginationParams(req);
    const query: any = {};

    // Tenant filter from the server-derived identity (a super admin with no Mahallu picked sees all);
    // a non-super user with no Mahallu is refused instead of being given an unscoped query.
    const scopeFilter = tenantFilterFor(req, res);
    if (!scopeFilter) return;
    Object.assign(query, scopeFilter);

    // Filter by status - default to active only, unless explicitly requested
    if (status) {
      query.status = status;
    } else {
      // By default, exclude deleted members
      query.status = { $ne: 'deleted' };
    }

    // Exclude deceased members by default
    query.isDead = { $ne: true };

    if (familyId) query.familyId = familyId;
    if (gender) query.gender = gender;
    // Exact blood group, spelled as the app stores it ('O -ve'); same list the blood bank report accepts.
    const bloodGroup = req.query.bloodGroup;
    if (bloodGroup !== undefined && bloodGroup !== '') {
      if (typeof bloodGroup !== 'string' || !BLOOD_GROUPS.includes(bloodGroup)) {
        return res.status(400).json({ success: false, message: 'Please choose a valid blood group.' });
      }
      query.bloodGroup = bloodGroup;
    }
    if (req.query.institutionId) query.educationInstitutionId = req.query.institutionId;
    if (req.query.localityFacilityId) query.localityFacilityId = req.query.localityFacilityId;
    if (req.query.unenrolled === 'true') {
      // Students/children with no institution linkage
      query.educationInstitutionId = { $exists: false };
      query.localityFacilityId = { $exists: false };
    }
    if (search) {
      query.$or = [
        { name: { $regex: regexLiteral(search), $options: 'i' } },
        { mahallId: { $regex: regexLiteral(search), $options: 'i' } },
        { familyName: { $regex: regexLiteral(search), $options: 'i' } },
        { phone: { $regex: regexLiteral(search), $options: 'i' } },
      ];
    }

    const sort: any = {};
    if (sortBy === 'mahallId') sort.mahallId = 1;
    else if (sortBy === 'name') sort.name = 1;
    else if (sortBy === 'family') {
      // Family-wise: members of one family stay together, keyed on the family's own id. The denormalised
      // familyName is not used: renaming a family does not update it, so it could split one family in two.
      // Within a family, members come in the order they joined it; _id makes the order identical on every page.
      sort.familyId = 1;
      sort.createdAt = 1;
      sort._id = 1;
    } else sort.createdAt = -1;
    // Imported members share one createdAt: without a tie-break, pages repeat some and skip others.
    sort._id ??= -1;

    const [members, total] = await Promise.all([
      Member.find(query)
        .populate('familyId', 'houseName mahallId')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      Member.countDocuments(query),
    ]);

    res.json(createPaginationResponse(members, total, page, limit));
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the members right now. Please try again.');
  }
};

export const getMemberById = async (req: AuthRequest, res: Response) => {
  try {
    const member = await Member.findById(req.params.id).populate('familyId', 'houseName mahallId');
    if (!member) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }
    
    // Verify tenant ownership
    if (!verifyTenantOwnership(req, res, member.tenantId, 'Member')) {
      return;
    }
    
    res.json({ success: true, data: member });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the member right now. Please try again.');
  }
};

export const createMember = async (req: AuthRequest, res: Response) => {
  try {
    const { familyId, familyName: sentFamilyName, ...rest } = req.body;
    const memberData = normalizeMemberFields(rest);

    // The Mahallu comes from the server-derived identity; a non-super user with none is refused.
    const finalTenantId = writeTenantOf(req);

    if (!finalTenantId) {
      return res.status(400).json({
        success: false,
        message: 'Please select a Mahallu before continuing.',
      });
    }

    // Verify family exists and belongs to the same tenant
    let family;
    if (familyId) {
      if (!isValidId(familyId)) {
        return res.status(400).json({ success: false, message: MSG.badId });
      }
      family = await Family.findById(familyId);
      if (!family) {
        return res.status(404).json({
          success: false,
          message: "We couldn't find that family. It may have been removed.",
        });
      }

      // Ensure family belongs to the same tenant
      if (family.tenantId.toString() !== finalTenantId) {
        return res.status(403).json({
          success: false,
          message: 'This family belongs to another Mahallu.',
        });
      }

      // Restrict: a family can only have one family head
      if (memberData.isFamilyHead) {
        const existingHead = await Member.findOne({
          familyId: family._id,
          isFamilyHead: true,
          status: { $ne: 'deleted' },
        });
        if (existingHead) {
          return res.status(400).json({
            success: false,
            message: `This family already has a family head (${existingHead.name}). A family can only have one head.`,
          });
        }
      }
    }

    // Use family's houseName if familyName not provided
    const familyName = sentFamilyName || family?.houseName;
    if (!familyName) {
      return res.status(400).json({
        success: false,
        message: 'Please enter the family name.',
      });
    }

    // Only the family head signs in, with their phone number as the sign-in name: a head needs one,
    // and it must not already be another member's sign-in name in this Mahallu.
    if (memberData.isFamilyHead) {
      if (!memberData.phone) {
        return res.status(400).json({ success: false, message: HEAD_PHONE_REQUIRED });
      }

      const existingMemberUser = await User.findOne({
        phone: memberData.phone,
        tenantId: finalTenantId,
        role: 'member',
      });

      if (existingMemberUser) {
        return res.status(400).json({
          success: false,
          message: 'A member with this phone number already exists in this Mahallu. Please use a different number.',
        });
      }
    }

    const buildMember = () =>
      new Member({
        ...memberData,
        familyId: familyId || memberData.familyId,
        familyName,
        tenantId: finalTenantId,
      });

    let member;
    if (family && family.mahallId) {
      // Auto-generate mahallId (Member ID) based on Family ID. Format: FID123-1, FID123-2, etc.
      // The number comes from the atomic per-family counter, so concurrent adds (and deletes) can
      // never be handed the same id; if the database reports the id as taken, the next one is used.
      const familyMahallId = family.mahallId;
      member = await createWithSequence(
        memberKey(finalTenantId, family._id),
        { seed: memberSeed(finalTenantId, family), field: 'mahallId' },
        async (n) => {
          const doc = buildMember();
          doc.mahallId = `${familyMahallId}-${n}`;
          await doc.save();
          return doc;
        }
      );
    } else {
      member = buildMember();
      await member.save();
    }

    // If this member is the family head, update the family's familyHead field
    if (memberData.isFamilyHead && family) {
      await Family.findByIdAndUpdate(family._id, { familyHead: member.name });
    }

    // A family head gets a sign-in (phone number + generated password); no other member has one.
    const { created: memberUserCreated } = await syncHeadLogin(member);
    const memberUserMessage = memberUserCreated
      ? 'Sign-in created for the family head. Open the member to see and share the sign-in details.'
      : 'No sign-in was created: only the family head signs in.';

    const memberResponse = await Member.findById(member._id).populate('familyId', 'houseName mahallId');
    res.status(201).json({
      success: true,
      data: memberResponse,
      memberUserCreated,
      memberUserMessage,
    });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t save the member. Please try again.');
  }
};

export const updateMember = async (req: AuthRequest, res: Response) => {
  try {
    // First check if member exists and belongs to tenant
    const existingMember = await Member.findById(req.params.id);
    if (!existingMember) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }
    
    // Verify tenant ownership
    if (!verifyTenantOwnership(req, res, existingMember.tenantId, 'Member')) {
      return;
    }

    const { familyId, familyName, ...rest } = req.body;
    const updateData = normalizeMemberFields(rest);

    // If familyId is being updated, verify the family exists and belongs to same tenant
    if (familyId) {
      if (!isValidId(familyId)) {
        return res.status(400).json({ success: false, message: MSG.badId });
      }
      const family = await Family.findById(familyId);
      if (!family) {
        return res.status(404).json({
          success: false,
          message: "We couldn't find that family. It may have been removed.",
        });
      }

      // Ensure family belongs to the same tenant
      if (!verifyTenantOwnership(req, res, family.tenantId, 'Family')) {
        return;
      }
      // ...and to the member's own Mahallu (a super admin passes the check above for any family).
      if (String(family.tenantId) !== String(existingMember.tenantId)) {
        return res.status(403).json({ success: false, message: 'This family belongs to another Mahallu.' });
      }

      // Update familyName if not provided
      if (!familyName) {
        updateData.familyName = family.houseName;
      }
    }

    // The family head signs in with their phone number, so a head cannot be left without one, and a
    // new number must not already be another member's sign-in name in this Mahallu.
    const willBeHead = 'isFamilyHead' in updateData ? updateData.isFamilyHead === true : existingMember.isFamilyHead === true;
    const nextPhone = 'phone' in updateData ? updateData.phone : existingMember.phone;
    if (willBeHead) {
      if (!nextPhone) {
        return res.status(400).json({ success: false, message: HEAD_PHONE_REQUIRED });
      }
      if (nextPhone !== existingMember.phone || !existingMember.isFamilyHead) {
        const holder = await User.findOne({
          phone: nextPhone,
          tenantId: existingMember.tenantId,
          role: 'member',
          memberId: { $ne: existingMember._id },
        });
        if (holder) {
          return res.status(400).json({
            success: false,
            message: 'A member with this phone number already exists in this Mahallu. Please use a different number.',
          });
        }
      }
    }

    const member = await Member.findByIdAndUpdate(
      req.params.id,
      { ...updateData, ...(familyId && { familyId }), ...(familyName && { familyName }) },
      { new: true, runValidators: true }
    ).populate('familyId', 'houseName mahallId');

    if (!member) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }

    // Keeps the head's sign-in on their current phone number and name.
    await syncHeadLogin(member);

    res.json({ success: true, data: member });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the member. Please try again.');
  }
};

export const updateMemberStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { status } = req.body;
    
    if (!status || !['active', 'inactive', 'deleted'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Please choose active, inactive or deleted.',
      });
    }

    // First check if member exists and belongs to tenant
    const member = await Member.findById(req.params.id);
    if (!member) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }
    
    // Verify tenant ownership
    if (!verifyTenantOwnership(req, res, member.tenantId, 'Member')) {
      return;
    }

    // Update member status
    member.status = status as 'active' | 'inactive' | 'deleted';
    await member.save();

    // The sign-in follows the member: off while inactive or deleted, back on for an active family head.
    await syncHeadLogin(member);
    
    const updatedMember = await Member.findById(member._id)
      .populate('familyId', 'houseName mahallId');
    
    res.json({ 
      success: true, 
      message: 'Member status updated',
      data: updatedMember,
    });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t update the member status. Please try again.');
  }
};

export const deleteMember = async (req: AuthRequest, res: Response) => {
  try {
    // First check if member exists and belongs to tenant
    const member = await Member.findById(req.params.id);
    if (!member) {
      return res.status(404).json({ success: false, message: "We couldn't find that member. It may have been removed." });
    }
    
    // Verify tenant ownership
    if (!verifyTenantOwnership(req, res, member.tenantId, 'Member')) {
      return;
    }

    // Update status to deleted instead of actually deleting
    member.status = 'deleted';
    await member.save();

    // Also switch off the linked sign-in
    await syncHeadLogin(member);
    
    res.json({ 
      success: true, 
      message: 'Member marked as deleted' 
    });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t delete the member. Please try again.');
  }
};

export const getMembersByFamily = async (req: AuthRequest, res: Response) => {
  try {
    const { familyId } = req.params;
    const { status } = req.query;

    const query: any = { familyId };
    // A family id from another Mahallu must not list that family's members (names, phones, ages).
    if (!req.isSuperAdmin) {
      if (!req.tenantId) return res.json({ success: true, data: [] });
      query.tenantId = req.tenantId;
    }

    // Filter by status - default to active only, unless explicitly requested
    if (status) {
      query.status = status;
    } else {
      // By default, exclude deleted members
      query.status = { $ne: 'deleted' };
    }

    // Exclude deceased members by default
    query.isDead = { $ne: true };

    const members = await Member.find(query)
      .populate('familyId', 'houseName mahallId')
      .sort({ createdAt: -1 });
    res.json({ success: true, data: members });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t load the members right now. Please try again.');
  }
};

/** An imported row's date of birth: a real 'YYYY-MM-DD' day (what the import dialog sends), not in the future. */
const importedDateOfBirth = (raw: unknown): string | undefined => {
  const value = String(raw ?? '').trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const day = parts ? parseDateOnly(value) : undefined;
  if (!parts || !day || day.getMonth() !== Number(parts[2]) - 1 || day.getDate() !== Number(parts[3])) return undefined;
  return isFutureDate(value) ? undefined : value;
};

const MEMBER_IMPORT_CHOICES = {
  bloodGroup: { category: 'blood_group', label: 'blood group' },
  relationship: { category: 'relationship', label: 'relationship' },
  occupationSector: { category: 'occupation_sector', label: 'occupation sector' },
  monthlyIncomeRange: { category: 'monthly_income_range', label: 'monthly income' },
};
/** The same limits as createMemberValidation. */
const MEMBER_IMPORT_MAX: Array<[field: string, max: number, label: string]> = [
  ['education', 150, 'qualification'],
  ['externalInstitution', 150, 'school or college'],
  ['relationshipOther', 100, 'relationship'],
  ['healthNotes', 500, 'health details'],
];

const listCell = (value: unknown): string[] | undefined => {
  const items = String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  return items.length > 0 ? items : undefined;
};

type ImportFamily = { _id: unknown; houseName: string; mahallId?: string };

/**
 * One family has one head, and heads sign in with their phone number, so it cannot be another member's sign-in:
 * the rules of createMember, checked for the whole file at once.
 */
const familyHeadErrors = async (tenantId: string, docs: Array<{ row: number; doc: any }>): Promise<RowError[]> => {
  const heads = docs.filter(({ doc }) => doc.isFamilyHead);
  if (heads.length === 0) return [];

  const [existingHeads, phoneHolders] = await Promise.all([
    Member.find({ tenantId, familyId: { $in: heads.map(({ doc }) => doc.familyId) }, isFamilyHead: true, status: { $ne: 'deleted' } })
      .select('familyId')
      .lean(),
    User.find({ tenantId, role: 'member', phone: { $in: heads.map(({ doc }) => doc.phone) } }).select('phone').lean(),
  ]);
  const familiesWithHead = new Set(existingHeads.map((m: any) => String(m.familyId)));
  const phonesInUse = new Set(phoneHolders.map((u: any) => String(u.phone)));

  const errors: RowError[] = [];
  for (const { row, doc } of heads) {
    if (familiesWithHead.has(String(doc.familyId))) {
      errors.push({ row, message: 'This family already has a family head. A family can only have one head.' });
    } else if (phonesInUse.has(doc.phone)) {
      errors.push({ row, message: 'Another family head already signs in with this phone number. Please use a different number.' });
    }
    // The rows after this one see it as taken.
    familiesWithHead.add(String(doc.familyId));
    phonesInUse.add(doc.phone);
  }
  return errors;
};

/**
 * Bulk import members (the Excel/CSV file is parsed client-side into a JSON array). Max 500 rows; nothing is saved
 * when any row is refused. With `dryRun: true` the rows are only checked.
 *
 * `familyId` puts every row in that one family (a family's own page). Without it each row names its own
 * `familyId` (the Members page).
 */
export const bulkImportMembers = async (req: AuthRequest, res: Response) => {
  try {
    const { familyId, members } = req.body;

    if (!Array.isArray(members) || members.length === 0) {
      return res.status(400).json({ success: false, message: 'Please add at least one member.' });
    }

    if (members.length > 500) {
      return res.status(400).json({ success: false, message: 'You can import up to 500 members at a time. Please split the file.' });
    }

    const families = new Map<string, ImportFamily>();
    if (familyId) {
      if (!isValidId(familyId)) {
        return res.status(400).json({ success: false, message: MSG.badId });
      }

      // Verify family exists and belongs to tenant
      const familyBelongs = await refBelongsToTenant(Family, familyId, req.tenantId);
      if (!familyBelongs) {
        return res.status(403).json({ success: false, message: "We couldn't find that family in this Mahallu." });
      }

      const family = await Family.findById(familyId).select('houseName mahallId').lean();
      if (!family) {
        return res.status(404).json({ success: false, message: "We couldn't find that family. It may have been removed." });
      }
      families.set(String(familyId), family);
    } else {
      if (!req.tenantId) {
        return res.status(400).json({ success: false, message: MSG.noTenant });
      }
      const ids = [...new Set(members.map((m: any) => m.familyId).filter(isValidId))];
      const found = await Family.find({ _id: { $in: ids }, tenantId: req.tenantId }).select('houseName mahallId').lean();
      found.forEach((family) => families.set(String(family._id), family));
    }

    const tenantId = String(req.tenantId);
    const errors: RowError[] = [];
    const valid: Array<{ row: number; doc: any }> = [];
    const invalidChoice = await loadChoiceCheck(members, MEMBER_IMPORT_CHOICES);

    members.forEach((m: any, i: number) => {
      const refuse = (message: string) => { errors.push({ row: i + 1, message }); };

      const rowFamilyId = String(familyId || m.familyId || '');
      const family = families.get(rowFamilyId);
      if (!family) return refuse(rowFamilyId ? "We couldn't find that family in this Mahallu." : 'Please select a family.');

      if (!m.name || typeof m.name !== 'string' || !m.name.trim()) return refuse('Please enter a name.');

      // Gender is required: Male + Female must add up to the total on the dashboard.
      if (!['male', 'female'].includes(m.gender)) return refuse('Please choose the gender (male or female).');

      // The personal details a new member must have, as on the New member form.
      const nameMl = String(m.nameMl ?? m.name_ml ?? '').trim();
      if (!nameMl) return refuse('Please enter the name in Malayalam.');
      const dateOfBirth = importedDateOfBirth(m.dateOfBirth);
      if (!dateOfBirth) return refuse('Please enter a valid date of birth (not in the future).');
      const phone = String(m.phone ?? '').trim();
      if (!isStoredPhone(phone)) return refuse(phoneMessage(phone));

      const badChoice = invalidChoice(m);
      if (badChoice) return refuse(`Please choose a valid ${badChoice}.`);
      const tooLong = MEMBER_IMPORT_MAX.find(([field, max]) => (cellText(m[field])?.length ?? 0) > max);
      if (tooLong) return refuse(`Please keep the ${tooLong[2]} to ${tooLong[1]} characters or less.`);
      const marriageCount = cellText(m.marriageCount);
      if (marriageCount && !/^\d{1,2}$/.test(marriageCount)) return refuse('Please enter the number of marriages as a whole number.');

      const maritalStatus = ['single', 'married', 'divorced', 'widowed'].includes(m.maritalStatus) ? m.maritalStatus : undefined;
      const relationship = cellText(m.relationship);
      const healthStatus = cellText(m.healthStatus);

      valid.push({
        row: i + 1,
        doc: {
          name: m.name.trim(),
          nameMl,
          familyId: rowFamilyId,
          familyName: family.houseName,
          gender: m.gender,
          dateOfBirth,
          age: calculateAge(dateOfBirth),
          phone,
          isFamilyHead: cellYesNo(m.isFamilyHead) === true,
          relationship,
          relationshipOther: relationship === 'other' ? cellText(m.relationshipOther) : undefined,
          maritalStatus,
          marriageCount: marriageCount ? Number(marriageCount) : undefined,
          bloodGroup: cellText(m.bloodGroup),
          healthStatus,
          healthNotes: healthStatus && healthStatus !== 'healthy' ? cellText(m.healthNotes) : undefined,
          isOrphan: cellYesNo(m.isOrphan),
          education: m.education || undefined,
          externalInstitution: cellText(m.externalInstitution),
          occupation: m.occupation || undefined,
          occupationSector: cellText(m.occupationSector),
          monthlyIncomeRange: cellText(m.monthlyIncomeRange),
          skills: listCell(m.skills),
          isJobSeeker: cellYesNo(m.isJobSeeker),
          isZakatPayer: cellYesNo(m.isZakatPayer),
          isZakatEligible: cellYesNo(m.isZakatEligible),
          // insertMany skips the model's save hook, which ticks this for a widowed woman unless stated otherwise.
          isWidow: cellYesNo(m.isWidow) ?? (maritalStatus === 'widowed' && m.gender === 'female' ? true : undefined),
          isVolunteer: cellYesNo(m.isVolunteer),
          volunteerSkills: listCell(m.volunteerSkills),
          tenantId: req.tenantId,
          status: 'active',
        },
      });
    });

    errors.push(...(await familyHeadErrors(tenantId, valid)));

    if (errors.length) {
      errors.sort((a, b) => a.row - b.row);
      return res.status(400).json({ success: false, message: 'Some details are missing or incorrect. Please check the form and try again.', errors });
    }

    if (req.body.dryRun === true) return res.json({ success: true, data: { imported: 0 } });

    const docs = valid.map(({ doc }) => doc);
    await Promise.all(
      [...families].map(async ([id, family]) => {
        const familyMahallId = family.mahallId;
        const familyDocs = docs.filter((doc) => doc.familyId === id);
        if (!familyMahallId || familyDocs.length === 0) return;
        // Reserve one block of consecutive ids from the atomic per-family counter (after validation, so
        // a rejected file burns no numbers). A block that overlaps an id already in use is discarded.
        const first = await reserveBlock(memberKey(tenantId, id), familyDocs.length, {
          seed: memberSeed(tenantId, family),
          taken: async (start, count) => {
            const ids = Array.from({ length: count }, (_, i) => `${familyMahallId}-${start + i}`);
            return !!(await Member.exists({ tenantId, mahallId: { $in: ids } }));
          },
        });
        familyDocs.forEach((doc, i) => { doc.mahallId = `${familyMahallId}-${first + i}`; });
      })
    );

    const created: any[] = await Member.insertMany(docs);

    // As in createMember: the family shows its head's name, and the head gets a sign-in. The members are saved by
    // now, so a sign-in that fails is counted, not thrown; saving that member again creates it.
    let signInsFailed = 0;
    for (const member of created.filter((m) => m.isFamilyHead)) {
      try {
        await Family.findByIdAndUpdate(member.familyId, { familyHead: member.name });
        await syncHeadLogin(member);
      } catch (error: any) {
        signInsFailed += 1;
        console.error(`Member import: no sign-in created for family head ${member._id}:`, error?.code ?? error?.name);
      }
    }

    res.status(201).json({ success: true, data: { imported: created.length, signInsFailed } });
  } catch (error: any) {
    sendFailure(res, error, 'We couldn\'t import the members. Please try again.', 400);
  }
};
