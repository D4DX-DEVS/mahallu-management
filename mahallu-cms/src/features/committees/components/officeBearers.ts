import { CommitteeOfficeBearer } from '@/types';

/* Office bearer roles and row helpers shared by the current and past Mahallu committee forms. */

export const ROLE_OPTIONS = [
  'President',
  'Vice President',
  'Secretary',
  'Joint Secretary',
  'Treasurer',
  'Executive Member',
  'Advisor',
].map((role) => ({ value: role, label: role }));

/** Roles one person at a time can hold; the API enforces the same rule. */
export const SINGLE_HOLDER_ROLES = ['President', 'Secretary', 'Treasurer'];

export interface BearerRow {
  key: number;
  role: string;
  /** Member id, when the office bearer is picked from the member list. */
  member: string;
  /** Typed name, for a past term's office bearer who is not in the member list. */
  memberName: string;
  /** True when the row takes a typed name instead of a member. */
  typed: boolean;
}

let rowKey = 0;
export const newRow = (role = '', member = '', memberName = '', typed = false): BearerRow => ({
  key: ++rowKey,
  role,
  member,
  memberName,
  typed,
});

/** Rows for saved office bearers. A removed member keeps its saved name as a typed row. */
export const rowsFromBearers = (bearers: CommitteeOfficeBearer[] = []): BearerRow[] =>
  bearers.map((bearer) => {
    const id = typeof bearer.member === 'string' ? bearer.member : (bearer.member?.id ?? '');
    return id ? newRow(bearer.role, id) : newRow(bearer.role, '', bearer.memberName ?? '', true);
  });

/** The name to show for a saved office bearer. */
export const bearerName = (bearer: CommitteeOfficeBearer) =>
  (bearer.member && typeof bearer.member === 'object' ? bearer.member.name : '') || bearer.memberName || '';

export const duplicateRoleIn = (rows: BearerRow[]) =>
  SINGLE_HOLDER_ROLES.find((role) => rows.filter((row) => row.role === role).length > 1);

const hasPerson = (row: BearerRow) => (row.typed ? row.memberName.trim() !== '' : row.member !== '');

/**
 * Checks the rows before saving. Returns the error to show, or the office
 * bearers to send (empty rows dropped).
 */
export const prepareRows = (rows: BearerRow[]): { error: string } | { bearers: CommitteeOfficeBearer[] } => {
  const filled = rows.filter((row) => row.role || hasPerson(row));
  if (filled.some((row) => !row.role || !hasPerson(row))) {
    return {
      error: 'Please choose both a role and a person for every office bearer, or remove the empty row.',
    };
  }
  const duplicate = duplicateRoleIn(filled);
  if (duplicate) return { error: `Only one person can be ${duplicate}.` };
  return {
    bearers: filled.map((row) =>
      row.typed
        ? { role: row.role, memberName: row.memberName.trim() }
        : { role: row.role, member: row.member }
    ),
  };
};
