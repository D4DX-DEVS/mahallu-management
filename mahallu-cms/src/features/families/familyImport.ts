import type { Tenant } from '../../types/tenant.ts';
import { choiceColumn, textColumn } from '../../utils/csvImport.ts';
import type { ColumnSpec } from '../../utils/csvImport.ts';
import { PHONE_CELL_HINT, normalizePhoneCell } from '../members/memberRequired.ts';

const same = (values: string[]) => values.map((value) => ({ value, label: value }));

const oneSpaced = (name: string) => name.trim().replace(/\s+/g, ' ');
const gradeKey = (name: string) => oneSpaced(name).toLowerCase();

/** The varisangya grades a file uses, each once however it is spaced or cased. */
export const gradesInFile = (rows: Record<string, string>[]): string[] => {
  const byKey = new Map<string, string>();
  for (const { varisangyaGrade: name } of rows) if (name && !byKey.has(gradeKey(name))) byKey.set(gradeKey(name), oneSpaced(name));
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
};

/** What to tell the admin before saving a file with grades the Mahallu has not set up. The API adds them. */
export const newGradesNotice = (rows: Record<string, string>[], columns: ColumnSpec[]): string | undefined => {
  const known = new Set((columns.find((c) => c.key === 'varisangyaGrade')?.choices ?? []).map(gradeKey));
  const added = gradesInFile(rows).filter((name) => !known.has(gradeKey(name)));
  if (added.length === 0) return undefined;
  return `New varisangya grades: ${added.join(', ')}. They will be added to the Mahallu settings with the default varisangya amount. Check their amounts in Settings afterwards.`;
};

/** The Excel import's columns: the fields of the New family form, in its order, with this Mahallu's own lists. */
export const familyImportColumns = (settings: Pick<Tenant['settings'], 'varisangyaGrades' | 'areaOptions'>): ColumnSpec[] => {
  const grades = same((settings.varisangyaGrades ?? []).map((g) => g.name));
  const areas = same(settings.areaOptions ?? []);

  return [
    { key: 'houseName', ...textColumn('House Name', 200), required: true, example: 'Al-Hamd House' },
    { key: 'houseNameMl', ...textColumn('House Name (Malayalam)', 200), example: 'അൽ-ഹംദ് ഹൗസ്' },
    { key: 'houseNo', ...textColumn('House No.', 200), example: '12/345' },
    { key: 'varisangyaGrade', ...choiceColumn('Varisangya Grade', grades, 200), hint: 'A grade not set up yet is added to the Mahallu settings.' },
    { key: 'contactNo', label: 'Contact No.', normalize: normalizePhoneCell, hint: PHONE_CELL_HINT, example: '9876543210' },
    {
      key: 'wardNumber',
      label: 'Ward Number',
      normalize: (raw) => (/^\d+$/.test(raw) ? { value: raw } : { error: `Ward number must contain only digits (found "${raw}").` }),
      hint: 'Digits only.',
      example: '12',
    },
    // A Mahallu that has not set up a list yet can still type the value.
    { key: 'area', ...choiceColumn('Area', areas, areas.length ? 0 : 200), hint: 'The areas set up for this Mahallu.' },
    { key: 'areaMl', ...textColumn('Area (Malayalam)', 200) },
    { key: 'place', ...textColumn('Address', 300), example: 'Near Juma Masjid, Calicut' },
    { key: 'placeMl', ...textColumn('Address (Malayalam)', 300) },
    {
      key: 'economicStatus',
      ...choiceColumn('Economic Status', [
        { value: 'stable', label: 'Stable' },
        { value: 'struggling', label: 'Struggling' },
        { value: 'needs_assistance', label: 'Needs assistance' },
      ]),
    },
    {
      key: 'welfareStatus',
      ...choiceColumn('Welfare Status', [
        { value: 'none', label: 'None' },
        { value: 'receiving', label: 'Receiving' },
        { value: 'applied', label: 'Applied' },
        { value: 'needs_review', label: 'Needs review' },
      ]),
    },
    {
      key: 'housingType',
      ...choiceColumn('Housing Type', [
        { value: 'own', label: 'Own house' },
        { value: 'rented', label: 'Rented' },
        { value: 'shared', label: 'Shared' },
        { value: 'none', label: 'No housing' },
      ]),
    },
    { key: 'specialRequirements', ...textColumn('Special Requirements', 200) },
    // In the earlier CSV template. The head is now set by the members file (Family Head = Yes), as on the forms.
    { key: 'familyHead', ...textColumn('Family Head', 200), notInTemplate: true },
    { key: 'familyHeadMl', ...textColumn('Family Head (Malayalam)', 200), notInTemplate: true },
  ];
};
