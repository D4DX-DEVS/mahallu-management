import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import Counter from '../models/Counter';
import Family from '../models/Family';
import Member from '../models/Member';
import Tenant from '../models/Tenant';
import User from '../models/User';
import { MasterCategoryValue } from '../models/MasterCategory';
import { bulkImportFamilies, getAllFamilies } from '../controllers/familyController';
import { bulkImportMembers, getAllMembers } from '../controllers/memberController';
import { call, installFake, oid, Installed } from './support/fakeMongo';

/**
 * The Excel import of the Families and Members pages: a members file whose rows name their own family, family heads
 * who get a sign-in, the forms' optional fields, and the check-only pass (`dryRun`) made before anything is saved.
 */
describe('[isolated] excelImport', () => {
  const A = oid();
  const B = oid();
  const F1 = oid();
  const F2 = oid();
  const FOREIGN = oid();

  const fakes: Record<string, Installed> = {};
  const insertMany = { family: (Family as any).insertMany, member: (Member as any).insertMany };
  const secret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = 'excel-import-test-secret';
    fakes.families = installFake(Family, [
      { _id: F1, tenantId: A, mahallId: 'FID1', houseName: 'House One', status: 'approved' },
      { _id: F2, tenantId: A, mahallId: 'FID2', houseName: 'House Two', status: 'approved' },
      { _id: FOREIGN, tenantId: B, mahallId: 'FID1', houseName: 'Elsewhere', status: 'approved' },
    ]);
    fakes.members = installFake(Member, [
      { _id: oid(), tenantId: A, familyId: F2, mahallId: 'FID2-1', name: 'Old Head', isFamilyHead: true, status: 'active' },
    ]);
    fakes.users = installFake(User, [{ _id: oid(), tenantId: A, role: 'member', phone: '9000000009', status: 'active' }]);
    fakes.counters = installFake(Counter, []);
    fakes.tenants = installFake(Tenant, [{ _id: A, code: 'A' }]);
    fakes.values = installFake(MasterCategoryValue, [
      { categoryId: oid(), categoryKey: 'blood_group', code: 'O +ve', label: 'O +ve' },
      { categoryId: oid(), categoryKey: 'relationship', code: 'other', label: 'Other' },
      { categoryId: oid(), categoryKey: 'housing_type', code: 'own', label: 'Own House' },
    ]);
    // The fake has no insertMany: route it to the fake's create.
    (Family as any).insertMany = (docs: any[]) => (Family as any).create(docs);
    (Member as any).insertMany = (docs: any[]) => (Member as any).create(docs);
  });
  afterEach(() => {
    (Family as any).insertMany = insertMany.family;
    (Member as any).insertMany = insertMany.member;
    Object.values(fakes).forEach((fake) => fake.restore());
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
  });

  const admin = { user: { _id: oid(), role: 'mahall', tenantId: A }, tenantId: String(A), isSuperAdmin: false };
  const row = (over: Record<string, unknown> = {}) => ({
    familyId: String(F1), name: 'Ahmed Ali', nameMl: 'അഹമ്മദ് അലി', gender: 'male', dateOfBirth: '1990-05-14', phone: '9876543210', ...over,
  });
  const importMembers = (members: unknown[], extra: Record<string, unknown> = {}) =>
    call(bulkImportMembers, { ...admin, body: { members, ...extra } });
  const saved = () => fakes.members.store.docs.filter((d) => d.name !== 'Old Head') as any[];

  test('each row goes to its own family, with that family\'s name and its own member ids', async () => {
    const reply = await importMembers([row(), row({ familyId: String(F2), name: 'Bilal' }), row({ name: 'Child' })]);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.data.imported, 3);
    assert.deepEqual(saved().map((d) => [d.name, d.familyName, d.mahallId]).sort(), [
      ['Ahmed Ali', 'House One', 'FID1-1'],
      ['Bilal', 'House Two', 'FID2-2'],
      ['Child', 'House One', 'FID1-2'],
    ]);
  });

  test('a family of another Mahallu, an unknown one or none at all is refused by row, and nothing is saved', async () => {
    const reply = await importMembers([row(), row({ familyId: String(FOREIGN) }), row({ familyId: 'FID1' }), row({ familyId: '' })]);
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body.errors, [
      { row: 2, message: "We couldn't find that family in this Mahallu." },
      { row: 3, message: "We couldn't find that family in this Mahallu." },
      { row: 4, message: 'Please select a family.' },
    ]);
    assert.equal(saved().length, 0);
  });

  test('without a Mahallu there is nothing to import into', async () => {
    const reply = await call(bulkImportMembers, { user: { role: 'super_admin' }, isSuperAdmin: true, tenantId: undefined, body: { members: [row()] } });
    assert.equal(reply.status, 400);
    assert.equal(saved().length, 0);
  });

  test('a family head is shown on the family and gets a sign-in; other members get none', async () => {
    const reply = await importMembers([row({ isFamilyHead: 'true' }), row({ name: 'Child', isFamilyHead: 'false' })]);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.data.signInsFailed, 0);
    assert.equal(fakes.families.store.docs.find((d) => String(d._id) === String(F1))?.familyHead, 'Ahmed Ali');
    const accounts = fakes.users.store.docs.filter((d) => d.memberId) as any[];
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].phone, '9876543210');
    assert.equal(String(accounts[0].memberId), String(saved().find((d) => d.isFamilyHead)._id));
  });

  test('a second head for a family, or a head on a phone number already used to sign in, is refused', async () => {
    const head = (over: Record<string, unknown>) => row({ isFamilyHead: 'true', ...over });
    const reply = await importMembers([
      head({}),
      head({ name: 'Second', phone: '9111111111' }),
      head({ name: 'Third', familyId: String(F2), phone: '9222222222' }),
    ]);
    assert.equal(reply.status, 400);
    assert.deepEqual(reply.body.errors.map((e: any) => e.row), [2, 3]);
    assert.match(reply.body.errors[0].message, /already has a family head/);

    const taken = await importMembers([head({ phone: '9000000009' })]);
    assert.equal(taken.status, 400);
    assert.match(taken.body.errors[0].message, /already signs in with this phone number/);
    assert.equal(saved().length, 0);
  });

  test('the optional form fields are saved, and a value outside the choices is refused', async () => {
    const reply = await importMembers([
      row({
        name: 'Khadeeja', gender: 'female', maritalStatus: 'widowed', marriageCount: '1', bloodGroup: 'O +ve',
        relationship: 'other', relationshipOther: 'Aunt', healthStatus: 'healthy', healthNotes: 'dropped when healthy',
        isOrphan: 'true', skills: 'tailoring, cooking', externalInstitution: 'GHSS',
      }),
    ]);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const [doc] = saved();
    assert.equal(doc.bloodGroup, 'O +ve');
    assert.equal(doc.relationshipOther, 'Aunt');
    assert.equal(doc.marriageCount, 1);
    assert.equal(doc.isOrphan, true);
    assert.equal(doc.isWidow, true, 'a widowed woman is marked a widow, as when saved from the form');
    assert.equal(doc.healthNotes, undefined);
    assert.deepEqual([...doc.skills], ['tailoring', 'cooking']);

    const bad = await importMembers([row({ bloodGroup: 'Z' })]);
    assert.deepEqual(bad.body.errors, [{ row: 1, message: 'Please choose a valid blood group.' }]);
  });

  test('a dry run reports the same errors and saves nothing, not even a number', async () => {
    const good = await importMembers([row({ isFamilyHead: 'true' })], { dryRun: true });
    assert.equal(good.status, 200, JSON.stringify(good.body));
    const bad = await importMembers([row({ phone: '1' })], { dryRun: true });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.errors[0].row, 1);
    assert.equal(saved().length, 0);
    assert.equal(fakes.counters.store.docs.length, 0);
    assert.equal(fakes.users.store.docs.length, 1);
  });

  test('records saved at the same moment, as an import does, list in one fixed order on every page', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const ids = Array.from({ length: 5 }, () => oid());
    fakes.families.store.docs.length = 0;
    fakes.members.store.docs.length = 0;
    for (const [i, _id] of ids.entries()) {
      fakes.families.store.docs.push({ _id, tenantId: A, mahallId: `FID${i}`, houseName: 'Same', createdAt });
      fakes.members.store.docs.push({ _id, tenantId: A, familyId: F1, name: 'Same', status: 'active', createdAt });
    }
    const newestFirst = ids.map(String).reverse();
    for (const [list, sortBy] of [[getAllFamilies, undefined], [getAllMembers, undefined], [getAllMembers, 'name']] as const) {
      const seen: string[] = [];
      for (const page of ['1', '2', '3']) {
        const reply = await call(list, { ...admin, query: { page, limit: '2', ...(sortBy ? { sortBy } : {}) } });
        seen.push(...reply.body.data.map((d: any) => String(d._id)));
      }
      assert.deepEqual(seen, newestFirst);
    }
  });

  test('families: house no., ward and the welfare fields are saved; a bad choice is refused; a dry run saves nothing', async () => {
    const importFamilies = (families: unknown[], extra = {}) => call(bulkImportFamilies, { ...admin, body: { families, ...extra } });
    const full = { houseName: 'New House', houseNo: '12/345', wardNumber: '7', housingType: 'own', welfareStatus: 'applied', specialRequirements: 'Ramp' };

    assert.equal((await importFamilies([full], { dryRun: true })).status, 200);
    assert.equal(fakes.families.store.docs.length, 3);
    for (const [bad, message] of [
      [{ ...full, housingType: 'castle' }, 'Please choose a valid housing type.'],
      [{ ...full, welfareStatus: 'maybe' }, 'Please choose a valid welfare status.'],
    ] as const) {
      const reply = await importFamilies([full, bad]);
      assert.deepEqual(reply.body.errors, [{ row: 2, message }]);
    }
    assert.equal(fakes.families.store.docs.length, 3);

    const reply = await importFamilies([full]);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const doc = fakes.families.store.docs.find((d) => d.houseName === 'New House') as any;
    assert.deepEqual(
      [doc.houseNo, doc.wardNumber, doc.housingType, doc.welfareStatus, doc.specialRequirements, doc.status, doc.mahallId],
      ['12/345', '7', 'own', 'applied', 'Ramp', 'approved', 'FID3']
    );
  });

  test('members and families keep a phone number of another country; a head signs in with it', async () => {
    const reply = await importMembers([row({ isFamilyHead: 'true', phone: '+971501234567' })]);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(saved()[0].phone, '+971501234567');
    assert.equal((fakes.users.store.docs.find((d) => d.memberId) as any).phone, '+971501234567');
    const bad = await importMembers([row({ phone: '+97150' })], { dryRun: true });
    assert.deepEqual(bad.body.errors, [{ row: 1, message: 'Please enter a valid phone number for the selected country.' }]);
  });

  describe('varisangya grades the Mahallu has not set up', () => {
    const importFamilies = (families: unknown[], extra = {}) => call(bulkImportFamilies, { ...admin, body: { families, ...extra } });
    const settings = (value: unknown) => { fakes.tenants.store.docs[0].settings = value; };
    const grades = () => (fakes.tenants.store.docs[0] as any).settings.varisangyaGrades.map((g: any) => [g.name, g.amount]);
    const gradeOf = (houseName: string) => (fakes.families.store.docs.find((d) => d.houseName === houseName) as any).varisangyaGrade;
    const house = (houseName: string, varisangyaGrade?: string) => ({ houseName, varisangyaGrade });

    test('are added to its settings after the existing ones, in serial order, at the default amount', async () => {
      settings({ varisangyaAmount: 60, varisangyaGrades: [{ name: 'Gold', amount: 500 }, { name: 'Grade A', amount: 100 }], areaOptions: ['North'] });
      const reply = await importFamilies([
        house('H1', 'Grade 10'), house('H2', 'Grade F'), house('H3', 'grade  a'), house('H4', 'Grade 2'), house('H5', 'Grade E'), house('H6', 'grade e'), house('H7'),
      ]);
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      assert.deepEqual(grades(), [['Gold', 500], ['Grade A', 100], ['Grade 2', 60], ['Grade 10', 60], ['Grade E', 60], ['Grade F', 60]]);
      assert.deepEqual((fakes.tenants.store.docs[0] as any).settings.areaOptions, ['North'], 'other settings are untouched');
      assert.equal(gradeOf('H3'), 'Grade A', 'saved as settings spell it');
      assert.equal(gradeOf('H6'), 'Grade E');
      assert.equal(gradeOf('H7'), undefined);

      await importFamilies([house('H8', 'Grade F'), house('H9', 'GRADE E')]);
      assert.equal(grades().length, 6, 'a second import adds none of them again');
    });

    test('a file sent in parts names all its grades with the first one, so the order stays serial', async () => {
      settings({ varisangyaGrades: [] });
      const varisangyaGrades = ['Grade C', 'Grade A', 'Grade B'];
      await importFamilies([house('H1', 'Grade C'), house('H2', 'Grade A')], { varisangyaGrades });
      await importFamilies([house('H3', 'Grade B')], { varisangyaGrades });
      assert.deepEqual(grades(), [['Grade A', 0], ['Grade B', 0], ['Grade C', 0]]);
    });

    test('a Mahallu still on the standard list keeps it', async () => {
      settings({ varisangyaAmount: 40 });
      await importFamilies([house('H1', 'Grade E'), house('H2', 'Grade B')]);
      assert.deepEqual(grades(), [['Grade A', 100], ['Grade B', 75], ['Grade C', 50], ['Grade D', 25], ['Grade E', 40]]);
    });

    test('a dry run, or a file with a refused row, adds nothing', async () => {
      settings({ varisangyaGrades: [{ name: 'Grade A', amount: 100 }] });
      assert.equal((await importFamilies([house('H1', 'Grade Z')], { dryRun: true })).status, 200);
      assert.equal((await importFamilies([house('H1', 'Grade Z'), house('')])).status, 400);
      assert.deepEqual(grades(), [['Grade A', 100]]);
    });
  });
});
