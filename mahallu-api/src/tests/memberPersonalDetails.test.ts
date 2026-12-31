import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { validationResult } from 'express-validator';
import Member from '../models/Member';
import Family from '../models/Family';
import { bulkImportMembers } from '../controllers/memberController';
import { createMemberValidation } from '../validations/memberValidation';
import { call, installFake, oid } from './support/fakeMongo';

/**
 * A new member's personal details are required: name in Malayalam, date of birth (the age follows from it) and
 * phone, as well as the gender (memberGenderRequired.test.ts). Family heads adding members in the app are not
 * covered by this rule.
 */
describe('[isolated] memberPersonalDetails', () => {
  const FIELDS = ['nameMl', 'dateOfBirth', 'phone'];
  const COMPLETE = { name: 'Ahmed Ali', nameMl: 'അഹമ്മദ് അലി', dateOfBirth: '1990-05-14', phone: '9876543210' };

  /** Messages from the create-member checks of these fields, by default the three (the others need a database). */
  const messages = async (body: Record<string, unknown>, fields = FIELDS) => {
    const req: any = { body, query: {}, params: {}, headers: {} };
    for (const chain of createMemberValidation.filter((c: any) => fields.some((f) => (c.builder?.build?.().fields ?? []).includes(f)))) {
      await (chain as any).run(req);
    }
    return validationResult(req).array().map((e: any) => e.msg as string);
  };

  test('a new member with all three passes', async () => {
    assert.deepEqual(await messages(COMPLETE), []);
  });

  test('the family name is not asked for: the server knows it from the family', async () => {
    assert.deepEqual(await messages(COMPLETE, ['familyName']), []);
  });

  test('each one missing or blank is refused with its own message', async () => {
    assert.deepEqual(await messages({ name: 'Ahmed Ali' }), [
      'Please enter the name in Malayalam.',
      'Please choose the date of birth.',
      'Please enter the phone number.',
    ]);
    assert.deepEqual(await messages({ ...COMPLETE, nameMl: '  ', dateOfBirth: '', phone: ' ' }), [
      'Please enter the name in Malayalam.',
      'Please choose the date of birth.',
      'Please enter the phone number.',
    ]);
  });

  test('a bad date of birth or phone is refused', async () => {
    assert.deepEqual(await messages({ ...COMPLETE, dateOfBirth: 'yesterday' }), ['Please choose a valid date of birth.']);
    assert.deepEqual(await messages({ ...COMPLETE, dateOfBirth: '2999-01-01' }), ['Date of birth cannot be in the future']);
    assert.deepEqual(await messages({ ...COMPLETE, phone: '98765' }), ['Please enter a 10-digit phone number.']);
  });

  describe('bulk import', () => {
    const TENANT = oid();
    const FAMILY = oid();
    const ROW = { name: 'Ahmed Ali', gender: 'male', nameMl: 'അഹമ്മദ് അലി', dateOfBirth: '1990-05-14', phone: '9876543210' };

    const importRows = async (rows: Array<Record<string, unknown>>) => {
      // No Family ID, so no member IDs are reserved (idCounters.test.ts covers that).
      const families = installFake(Family, [{ _id: FAMILY, tenantId: TENANT, houseName: 'House', status: 'approved' }]);
      const members = installFake(Member, []);
      // The fake has no insertMany: route it to the fake's create.
      const insertMany = (Member as any).insertMany;
      (Member as any).insertMany = async (docs: any[]) => (Member as any).create(docs);
      try {
        const reply = await call(bulkImportMembers, {
          user: { _id: oid(), role: 'mahall', tenantId: TENANT },
          tenantId: String(TENANT),
          isSuperAdmin: false,
          body: { familyId: String(FAMILY), members: rows },
        });
        return { reply, docs: members.store.docs };
      } finally {
        (Member as any).insertMany = insertMany;
        families.restore();
        members.restore();
      }
    };

    test('a complete row is saved with its date of birth, age and phone', async () => {
      const { reply, docs } = await importRows([ROW, { ...ROW, name: 'Child', dateOfBirth: '2015-01-01' }]);
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      assert.equal(docs.length, 2);
      const [first] = docs as any[];
      assert.equal(first.nameMl, 'അഹമ്മദ് അലി');
      assert.equal(first.phone, '9876543210');
      assert.equal(new Date(first.dateOfBirth).getUTCFullYear(), 1990);
      assert.ok(first.age >= 35, 'the age follows from the date of birth');
      assert.equal((docs as any[])[1].phone, '9876543210', 'a child can share a parent’s number');
    });

    test('a row missing a detail, or with a bad one, is refused by row and nothing is saved', async () => {
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ ...ROW, nameMl: '' }, 'Please enter the name in Malayalam.'],
        [{ ...ROW, dateOfBirth: undefined }, 'Please enter a valid date of birth (not in the future).'],
        [{ ...ROW, dateOfBirth: '1990-02-30' }, 'Please enter a valid date of birth (not in the future).'],
        [{ ...ROW, dateOfBirth: '2999-01-01' }, 'Please enter a valid date of birth (not in the future).'],
        [{ ...ROW, phone: '' }, 'Please enter a 10-digit phone number.'],
        [{ ...ROW, phone: '98765' }, 'Please enter a 10-digit phone number.'],
      ];
      for (const [bad, message] of cases) {
        const { reply, docs } = await importRows([ROW, bad]);
        assert.equal(reply.status, 400, JSON.stringify(bad));
        assert.deepEqual(reply.body.errors, [{ row: 2, message }]);
        assert.equal(docs.length, 0);
      }
    });
  });
});
