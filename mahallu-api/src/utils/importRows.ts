import { MasterCategoryValue } from '../models/MasterCategory';

/** Helpers shared by the family and member Excel/CSV imports. */

export interface RowError {
  row: number;
  message: string;
}

/** A trimmed cell, or undefined when it is blank. */
export const cellText = (value: unknown): string | undefined => String(value ?? '').trim() || undefined;

/** The import dialog sends a Yes/No column as 'true' / 'false'; a blank cell is undefined (not stated). */
export const cellYesNo = (value: unknown): boolean | undefined => {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
};

/**
 * Checks choice columns (field -> master category) against the live category values, as the create forms' routes
 * do with validCategoryValue, but with one query for the whole file. Returns the label of a row's first invalid
 * choice, or undefined. Nothing is queried when no row fills any of the columns.
 */
export const loadChoiceCheck = async (
  rows: Array<Record<string, unknown>>,
  choices: Record<string, { category: string; label: string }>
): Promise<(row: Record<string, unknown>) => string | undefined> => {
  const used = Object.entries(choices).filter(([field]) => rows.some((row) => cellText(row[field])));
  if (used.length === 0) return () => undefined;

  const values = await MasterCategoryValue.find({ categoryKey: { $in: used.map(([, c]) => c.category) } })
    .select('categoryKey code')
    .lean();
  const valid = new Set(values.map((v: any) => `${v.categoryKey}:${v.code}`));
  return (row) =>
    used.find(([field, c]) => cellText(row[field]) && !valid.has(`${c.category}:${cellText(row[field])}`))?.[1].label;
};
