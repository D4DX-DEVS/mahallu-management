import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOB_REQUIRED_MESSAGE,
  NAME_ML_REQUIRED_MESSAGE,
  PHONE_REQUIRED_MESSAGE,
  normalizeDateOfBirthCell,
  normalizePhoneCell,
  requiredDateOfBirthSchema,
  requiredNameMlSchema,
  requiredPhoneSchema,
} from '../src/features/members/memberRequired.ts';

// A new member's personal details are required on the New member form, Quick add member and the CSV import;
// the API refuses a new member without them (memberValidation.ts, bulkImportMembers).
const firstError = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  result.success ? undefined : result.error!.issues[0].message;

const isoDaysFromToday = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('the required personal details on a new member', () => {
  test('name in Malayalam: blank or missing is refused', () => {
    assert.equal(firstError(requiredNameMlSchema.safeParse(undefined)), NAME_ML_REQUIRED_MESSAGE);
    assert.equal(firstError(requiredNameMlSchema.safeParse('   ')), NAME_ML_REQUIRED_MESSAGE);
    assert.equal(requiredNameMlSchema.parse(' അഹമ്മദ് '), 'അഹമ്മദ്');
  });

  test('date of birth: missing, not a real day, or in the future is refused; today is fine', () => {
    assert.equal(firstError(requiredDateOfBirthSchema.safeParse(undefined)), DOB_REQUIRED_MESSAGE);
    assert.equal(firstError(requiredDateOfBirthSchema.safeParse('')), DOB_REQUIRED_MESSAGE);
    assert.equal(requiredDateOfBirthSchema.safeParse('2023-02-30').success, false);
    assert.equal(requiredDateOfBirthSchema.safeParse(isoDaysFromToday(1)).success, false);
    assert.equal(requiredDateOfBirthSchema.safeParse(isoDaysFromToday(0)).success, true);
    assert.equal(requiredDateOfBirthSchema.safeParse('1992-02-25').success, true);
  });

  test('phone: missing is refused, and it must be a full number of its country', () => {
    assert.equal(firstError(requiredPhoneSchema.safeParse(undefined)), PHONE_REQUIRED_MESSAGE);
    assert.equal(firstError(requiredPhoneSchema.safeParse('')), PHONE_REQUIRED_MESSAGE);
    assert.equal(requiredPhoneSchema.safeParse('98765').success, false);
    assert.equal(requiredPhoneSchema.safeParse('9876543210').success, true);
    assert.equal(requiredPhoneSchema.parse('+91 98765 43210'), '9876543210', 'an older record’s spelling is saved in the stored form');
    assert.equal(requiredPhoneSchema.parse('+971501234567'), '+971501234567');
    assert.equal(firstError(requiredPhoneSchema.safeParse('+97150')), 'Please enter a valid phone number for the selected country.');
  });
});

describe('CSV cells', () => {
  test('date of birth: day first or year first becomes YYYY-MM-DD', () => {
    assert.deepEqual(normalizeDateOfBirthCell('25-02-1992'), { value: '1992-02-25' });
    assert.deepEqual(normalizeDateOfBirthCell('5/2/1992'), { value: '1992-02-05' });
    assert.deepEqual(normalizeDateOfBirthCell('25.02.1992'), { value: '1992-02-25' });
    assert.deepEqual(normalizeDateOfBirthCell(' 1992-02-25 '), { value: '1992-02-25' });
  });

  test('date of birth: not a real day, another format, or in the future is an error', () => {
    for (const cell of ['30-02-1992', '1992/02/25', 'Feb 25 1992', '25-02-92', '2026']) {
      assert.ok('error' in normalizeDateOfBirthCell(cell), cell);
    }
    const [y, m, d] = isoDaysFromToday(1).split('-');
    assert.match((normalizeDateOfBirthCell(`${d}-${m}-${y}`) as { error: string }).error, /future/);
  });

  test('phone: spacing and +91 are dropped, any other country needs its +; a partial number is an error', () => {
    assert.deepEqual(normalizePhoneCell('98765 43210'), { value: '9876543210' });
    assert.deepEqual(normalizePhoneCell('+91 98765-43210'), { value: '9876543210' });
    assert.deepEqual(normalizePhoneCell('919876543210'), { value: '9876543210' });
    assert.deepEqual(normalizePhoneCell('+971 50 123 4567'), { value: '+971501234567' });
    for (const cell of ['98765', '971501234567', '+97150', '9.87654E+09', '98765432101', 'none']) {
      assert.ok('error' in normalizePhoneCell(cell), cell);
    }
  });
});
