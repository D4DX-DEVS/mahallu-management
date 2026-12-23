import type { Tenant } from '../../types/tenant.ts';
import { choiceColumn, textColumn } from '../../utils/csvImport.ts';
import type { ColumnSpec } from '../../utils/csvImport.ts';
import { normalizePhoneCell } from '../members/memberRequired.ts';

const same = (values: string[]) => values.map((value) => ({ value, label: value }));

/** The Excel import's columns: the fields of the New family form, in its order, with this Mahallu's own lists. */
export const familyImportColumns = (settings: Pick<Tenant['settings'], 'varisangyaGrades' | 'areaOptions'>): ColumnSpec[] => {
  const grades = same((settings.varisangyaGrades ?? []).map((g) => g.name));
  const areas = same(settings.areaOptions ?? []);

  return [
    { key: 'houseName', ...textColumn('House Name', 200), required: true, example: 'Al-Hamd House' },
    { key: 'houseNameMl', ...textColumn('House Name (Malayalam)', 200), example: 'അൽ-ഹംദ് ഹൗസ്' },
    { key: 'houseNo', ...textColumn('House No.', 200), example: '12/345' },
    // A Mahallu that has not set up a list yet can still type the value.
    { key: 'varisangyaGrade', ...choiceColumn('Varisangya Grade', grades, grades.length ? 0 : 200), hint: 'The grades set up for this Mahallu.' },
    { key: 'contactNo', label: 'Contact No.', normalize: normalizePhoneCell, hint: '10-digit mobile number.', example: '9876543210' },
    {
      key: 'wardNumber',
      label: 'Ward Number',
      normalize: (raw) => (/^\d+$/.test(raw) ? { value: raw } : { error: `Ward number must contain only digits (found "${raw}").` }),
      hint: 'Digits only.',
      example: '12',
    },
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
