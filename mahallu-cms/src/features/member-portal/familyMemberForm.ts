import { z } from 'zod';
import { requiredGenderSchema } from '../members/memberGender.ts';
import { requiredDateOfBirthSchema, requiredNameMlSchema, requiredPhoneSchema } from '../members/memberRequired.ts';
import { conditionalSchemaFields, normalizeConditionalFields, withConditionalRules } from '../members/memberFormFields.ts';
import { normalizeSocioEconomic, socioEconomicSchemaFields } from '../members/socioEconomicFields.ts';

/*
 * The form a family head adds a person with: the same details, and the same required ones, as the Mahallu admin's
 * New member form. Left out because they are the admin's to decide: the family, the family head tick, and the
 * welfare flags (orphan, widow, zakat, job seeker, volunteer). The API ignores those from a family head.
 */
const familyMemberShape = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Please enter the name (at least 2 characters).')
    .max(100, 'Please keep the name to 100 characters or less.'),
  nameMl: requiredNameMlSchema,
  gender: requiredGenderSchema,
  phone: requiredPhoneSchema,
  relationship: z.string().optional(),
  maritalStatus: z.string().optional(),
  marriageCount: z.preprocess(
    (val) => (val === '' || Number.isNaN(val) ? undefined : val),
    z.number().int('Please enter a whole number.').min(0).max(20, 'Please enter 20 or less.').optional()
  ),
  bloodGroup: z.string().optional(),
  healthStatus: z.string().optional(),
  education: z.string().optional(),
  occupation: socioEconomicSchemaFields.occupation,
  occupationSector: socioEconomicSchemaFields.occupationSector,
  monthlyIncomeRange: socioEconomicSchemaFields.monthlyIncomeRange,
  skills: socioEconomicSchemaFields.skills,
  ...conditionalSchemaFields,
  // Required here, after the shared optional field it replaces.
  dateOfBirth: requiredDateOfBirthSchema,
});

export const familyMemberSchema = withConditionalRules(familyMemberShape);
export type FamilyMemberFormData = z.infer<typeof familyMemberShape>;

/** Form values -> API payload: answers whose question is no longer shown, and blanks, are left out. */
export const familyMemberPayload = (data: FamilyMemberFormData): Record<string, unknown> => {
  const { dateOfBirth, relationshipOther, healthNotes, education } = normalizeConditionalFields(data);
  const { occupation, occupationSector, monthlyIncomeRange, skills } = normalizeSocioEconomic(data);
  return Object.fromEntries(
    Object.entries({
      name: data.name,
      nameMl: data.nameMl,
      gender: data.gender,
      dateOfBirth,
      phone: data.phone,
      relationship: data.relationship,
      relationshipOther,
      maritalStatus: data.maritalStatus,
      marriageCount: data.maritalStatus && data.maritalStatus !== 'single' ? data.marriageCount : undefined,
      bloodGroup: data.bloodGroup,
      healthStatus: data.healthStatus,
      healthNotes,
      education,
      externalInstitution: data.externalInstitution?.trim(),
      occupation,
      occupationSector,
      monthlyIncomeRange,
      skills,
    }).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0))
  );
};
