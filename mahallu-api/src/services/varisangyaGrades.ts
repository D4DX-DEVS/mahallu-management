import Tenant, { DEFAULT_VARISANGYA_GRADES } from '../models/Tenant';

const keyOf = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Adds to the Mahallu's settings every varisangya grade an import names that is not there yet, after the existing
 * ones and in serial order (Grade E, Grade F, ... Grade 2, Grade 10). A new grade starts at the Mahallu's default
 * amount, which is what a family with an unlisted grade was billed all along (varisangyaNotificationService).
 *
 * Returns how settings spell a grade, so "grade a" in a file is saved as the "Grade A" it means.
 */
export const ensureVarisangyaGrades = async (tenantId: string, names: string[]): Promise<(name: string) => string> => {
  const tenant: any = await Tenant.findById(tenantId).select('settings').lean();
  const stored: Array<{ name: string }> | undefined = tenant?.settings?.varisangyaGrades;
  const spelling = new Map((stored ?? DEFAULT_VARISANGYA_GRADES).map((g) => [keyOf(g.name), g.name]));

  const missing: string[] = [];
  for (const name of names) {
    const key = keyOf(name);
    if (!key || spelling.has(key)) continue;
    const clean = name.trim().replace(/\s+/g, ' ');
    spelling.set(key, clean);
    missing.push(clean);
  }

  if (missing.length > 0) {
    if (!stored) {
      // An older Mahallu without its own list shows the default grades: keep them when the list is first written.
      await Tenant.updateOne(
        { _id: tenantId, 'settings.varisangyaGrades': { $exists: false } },
        { $set: { 'settings.varisangyaGrades': DEFAULT_VARISANGYA_GRADES } }
      );
    }
    missing.sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }));
    const amount = tenant?.settings?.varisangyaAmount ?? 0;
    for (const name of missing) {
      // One at a time and only while absent, so two imports at once cannot add the same grade twice.
      await Tenant.updateOne(
        { _id: tenantId, 'settings.varisangyaGrades.name': { $ne: name } },
        { $push: { 'settings.varisangyaGrades': { name, amount } } }
      );
    }
  }

  return (name) => spelling.get(keyOf(name)) ?? name;
};
