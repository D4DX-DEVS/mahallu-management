import { choiceColumn, textColumn, yesNoColumn } from '../../utils/csvImport.ts';
import type { ColumnSpec, RowError } from '../../utils/csvImport.ts';
import { normalizeGenderCell } from './memberGender.ts';
import { PHONE_CELL_HINT, normalizeDateOfBirthCell, normalizePhoneCell } from './memberRequired.ts';

export interface ImportFamily {
  id: string;
  houseName: string;
  mahallId?: string;
}

export const DEFAULT_EDUCATION = ['Below SSLC', 'SSLC', 'Plus Two', 'Degree', 'Diploma', 'Post Graduation', 'Doctorate', 'MBBS'];
const same = (values: string[]) => values.map((value) => ({ value, label: value }));

/**
 * The family a row belongs to: "FID12 | Al-Hamd House" from the dropdown, a Family ID alone, or a house name that
 * only one family has. The cell becomes the family's record id.
 */
const familyColumn = (families: ImportFamily[]): Omit<ColumnSpec, 'key'> => {
  const byFamilyId = new Map(families.filter((f) => f.mahallId).map((f) => [f.mahallId!.toLowerCase(), f.id]));

  return {
    label: 'Family',
    // A family saved before Family IDs existed has only its house name.
    choices: families
      .map((f) => (f.mahallId ? `${f.mahallId} | ${f.houseName}` : f.houseName))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    hint: 'The family this member belongs to. Its Family ID alone (FID12) also works.',
    normalize: (raw) => {
      const text = raw.trim();
      const id = byFamilyId.get(text.split('|')[0].trim().toLowerCase());
      if (id) return { value: id };
      const sameName = families.filter((f) => f.houseName.trim().toLowerCase() === text.toLowerCase());
      if (sameName.length === 1) return { value: sameName[0].id };
      return {
        error:
          sameName.length > 1
            ? `More than one family is called "${text}". Enter the Family ID instead.`
            : `Family "${text}" was not found. Add the family first, or choose one from the dropdown.`,
      };
    },
  };
};

/** Dates pasted as plain values arrive as Excel's day number (33659 = 25-02-1992). Five digits, so never a year. */
const normalizeExcelDateOfBirth: ColumnSpec['normalize'] = (raw) =>
  normalizeDateOfBirthCell(
    /^\d{5}$/.test(raw.trim()) ? new Date((Number(raw) - 25569) * 86_400_000).toISOString().slice(0, 10) : raw
  );

/** The Excel import's columns: the fields of the New member form, in its order. */
export const memberImportColumns = (families: ImportFamily[], educationOptions?: string[]): ColumnSpec[] => [
  { key: 'familyId', ...familyColumn(families), required: true },
  {
    key: 'isFamilyHead',
    ...yesNoColumn('Family Head'),
    hint: 'Yes for one member of each family. A sign-in is created for them, on their phone number.',
  },
  {
    key: 'name',
    label: 'Full Name',
    required: true,
    normalize: (raw) => (raw.length < 2 || raw.length > 100 ? { error: 'Full name must be between 2 and 100 characters.' } : { value: raw }),
    example: 'Ahmed Ali',
  },
  { key: 'nameMl', ...textColumn('Name in Malayalam', 200), required: true, example: 'അഹമ്മദ് അലി' },
  {
    key: 'dateOfBirth',
    label: 'Date of Birth',
    required: true,
    normalize: normalizeExcelDateOfBirth,
    hint: 'Day-month-year. The age is worked out from it.',
    example: '25-02-1992',
  },
  {
    key: 'phone',
    label: 'Phone',
    required: true,
    normalize: normalizePhoneCell,
    hint: `${PHONE_CELL_HINT} A child can use a parent’s number.`,
    example: '9876543210',
  },
  { key: 'gender', label: 'Gender', required: true, choices: ['Male', 'Female'], normalize: normalizeGenderCell },
  {
    key: 'relationship',
    ...choiceColumn('Relationship to Head', [
      { value: 'head', label: 'Head' },
      { value: 'spouse', label: 'Spouse' },
      { value: 'son', label: 'Son' },
      { value: 'daughter', label: 'Daughter' },
      { value: 'father', label: 'Father' },
      { value: 'mother', label: 'Mother' },
      { value: 'other', label: 'Other' },
    ]),
  },
  {
    key: 'relationshipOther',
    ...textColumn('Relationship (specify)', 100),
    hint: 'Required when Relationship to Head is Other.',
    example: 'Grandmother',
  },
  {
    key: 'maritalStatus',
    ...choiceColumn('Marital Status', [
      { value: 'single', label: 'Single' },
      { value: 'married', label: 'Married' },
      { value: 'divorced', label: 'Divorced' },
      { value: 'widowed', label: 'Widowed' },
    ]),
  },
  {
    key: 'marriageCount',
    label: 'Number of Marriages',
    normalize: (raw) => (/^\d{1,2}$/.test(raw) ? { value: raw } : { error: `Number of marriages must be a whole number (found "${raw}").` }),
    example: '1',
  },
  {
    key: 'healthStatus',
    ...choiceColumn('Health Status', [
      { value: 'healthy', label: 'Healthy' },
      { value: 'under_treatment', label: 'Under treatment' },
      { value: 'chronic', label: 'Chronic illness' },
      { value: 'disabled', label: 'Disabled' },
      { value: 'critical', label: 'Critical' },
      { value: 'recovering', label: 'Recovering' },
    ]),
  },
  { key: 'healthNotes', ...textColumn('Health Details', 500), hint: 'Saved unless the Health Status is Healthy or blank.' },
  { key: 'bloodGroup', ...choiceColumn('Blood Group', same(['A +ve', 'A -ve', 'B +ve', 'B -ve', 'AB +ve', 'AB -ve', 'O +ve', 'O -ve'])) },
  { key: 'isOrphan', ...yesNoColumn('Orphan') },
  { key: 'education', ...choiceColumn('Qualification', same(educationOptions ?? DEFAULT_EDUCATION), 150) },
  { key: 'externalInstitution', ...textColumn('School or College', 150), hint: 'An outside school or college they study at.' },
  { key: 'occupation', ...textColumn('Occupation', 200), example: 'Teacher' },
  {
    key: 'occupationSector',
    ...choiceColumn('Occupation Sector', [
      { value: 'government', label: 'Government' },
      { value: 'private', label: 'Private' },
      { value: 'self_employed', label: 'Self employed' },
      { value: 'abroad', label: 'Abroad' },
      { value: 'unemployed', label: 'Unemployed' },
      { value: 'student', label: 'Student' },
      { value: 'homemaker', label: 'Homemaker' },
      { value: 'retired', label: 'Retired' },
      { value: 'none', label: 'None' },
    ]),
  },
  {
    key: 'monthlyIncomeRange',
    ...choiceColumn('Monthly Income', [
      { value: 'none', label: 'No income' },
      { value: 'below_10k', label: 'Below 10,000' },
      { value: '10k_25k', label: '10,000 - 25,000' },
      { value: '25k_50k', label: '25,000 - 50,000' },
      { value: 'above_50k', label: 'Above 50,000' },
    ]),
  },
  { key: 'skills', ...textColumn('Skills', 500), hint: 'Separate them with commas.', example: 'plumbing, driving' },
  { key: 'isJobSeeker', ...yesNoColumn('Job Seeker') },
  { key: 'isZakatPayer', ...yesNoColumn('Zakat Payer') },
  { key: 'isZakatEligible', ...yesNoColumn('Zakat Eligible') },
  { key: 'isWidow', ...yesNoColumn('Widow') },
  { key: 'isVolunteer', ...yesNoColumn('Volunteer') },
  { key: 'volunteerSkills', ...textColumn('Volunteer Skills', 500), hint: 'Separate them with commas.' },
];

/** What only shows when rows are compared, or two cells of one row. `row` counts the records from 1. */
export const checkMemberRows = (rows: Record<string, string>[]): RowError[] => {
  const errors: RowError[] = [];
  const headOf = new Map<string, string>();
  const headPhones = new Map<string, string>();

  rows.forEach((row, i) => {
    const refuse = (message: string) => errors.push({ row: i + 1, message });
    if (row.relationship === 'other' && !row.relationshipOther) refuse('Relationship (specify) is required when the relationship is Other.');
    if (row.isFamilyHead !== 'true') return;

    const otherHead = headOf.get(row.familyId);
    if (otherHead) refuse(`This family already has a head in the file (${otherHead}). A family can only have one head.`);
    else headOf.set(row.familyId, row.name);

    const samePhone = headPhones.get(row.phone);
    if (samePhone) refuse(`${samePhone} is also a family head with this phone number. Each head signs in with their own number.`);
    else headPhones.set(row.phone, row.name);
  });
  return errors;
};
