import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Committee from '../models/Committee';
import Member from '../models/Member';
import Meeting from '../models/Meeting';
import { archiveEndedMahalluCommittees } from '../services/committeeTermService';
import {
  getMahalluCommittee,
  getMahalluCommitteeHistory,
  saveMahalluCommittee,
  startNewMahalluTerm,
} from '../controllers/committeeController';
import { call, FakeStore, Installed, installFake, oid } from './support/fakeMongo';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (n: number) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);

// One root suite so this file's stubs never leak into other suites in the single `npm test` process.
describe('[isolated] Mahallu committee: an ended term moves to previous committees', () => {
  const tenantA = oid();
  const tenantB = oid();
  const M1 = oid();
  const M2 = oid();

  let installs: Installed[] = [];
  let committees: FakeStore;
  const fake = (Model: any, seed: any[] = []) => {
    const installed = installFake(Model, seed);
    installs.push(installed);
    return installed.store;
  };

  const current = (overrides: Record<string, unknown> = {}) => ({
    _id: oid(),
    tenantId: tenantA,
    kind: 'mahallu',
    name: 'Mahallu Committee',
    status: 'active',
    officeBearers: [
      { member: M1, memberName: 'Old Name', role: 'President' },
      { member: M2, memberName: 'Basheer', role: 'Secretary' },
    ],
    members: [M1, M2],
    ...overrides,
  });

  beforeEach(() => {
    installs = [];
    committees = fake(Committee);
    fake(Member, [
      { _id: M1, tenantId: tenantA, name: 'Hamza', status: 'active' },
      { _id: M2, tenantId: tenantA, name: 'Basheer', status: 'active' },
    ]);
    fake(Meeting);
  });

  afterEach(() => {
    installs.reverse().forEach((i) => i.restore());
  });

  const admin = { tenantId: String(tenantA), user: { role: 'mahall', _id: oid() } };
  const kindOf = (id: any) => committees.docs.find((d: any) => String(d._id) === String(id))?.kind;

  test('the day after the end date (IST) it moves, keeping its office bearers with their names as they are now', async () => {
    // ended 26 Nov: stored as that day's midnight UTC
    const ended = current({ termEndDate: new Date('2026-11-26T00:00:00.000Z') });
    committees.docs.push(ended);

    // still 26 Nov in India (23:00 IST): the term runs to the end of its last day
    assert.equal(await archiveEndedMahalluCommittees(tenantA, new Date('2026-11-26T17:30:00.000Z')), 0);
    assert.equal(kindOf(ended._id), 'mahallu');

    // 27 Nov 00:30 IST
    assert.equal(await archiveEndedMahalluCommittees(tenantA, new Date('2026-11-26T19:00:00.000Z')), 1);
    const moved = committees.docs.find((d: any) => String(d._id) === String(ended._id));
    assert.equal(moved.kind, 'mahallu_past');
    assert.equal(moved.status, 'inactive');
    assert.equal(moved.termEndDate.toISOString(), '2026-11-26T00:00:00.000Z', 'the end date is kept');
    assert.deepEqual(
      moved.officeBearers.map((b: any) => [b.memberName, b.role]),
      [['Hamza', 'President'], ['Basheer', 'Secretary']]
    );

    // running it again is a no-op
    assert.equal(await archiveEndedMahalluCommittees(tenantA, new Date('2026-11-28T00:00:00.000Z')), 0);
  });

  test('a term with no end date, or one ending later, stays current; one Mahallu at a time or all of them', async () => {
    const open = current({ termEndDate: null });
    const other = current({ tenantId: tenantB, termEndDate: new Date('2026-01-31T00:00:00.000Z') });
    committees.docs.push(open, other);
    const now = new Date('2026-12-21T06:00:00.000Z');

    assert.equal(await archiveEndedMahalluCommittees(tenantA, now), 0);
    assert.equal(kindOf(open._id), 'mahallu');
    assert.equal(kindOf(other._id), 'mahallu', 'another Mahallu is not touched');

    assert.equal(await archiveEndedMahalluCommittees(undefined, now), 1, 'the daily job sweeps every Mahallu');
    assert.equal(kindOf(other._id), 'mahallu_past');
    assert.equal(kindOf(open._id), 'mahallu');
  });

  test('the committee page: an ended committee is gone from current and listed under previous committees', async () => {
    const ended = current({ termStartDate: new Date('2026-11-14T00:00:00.000Z'), termEndDate: new Date(`${daysFromNow(-3)}T00:00:00.000Z`) });
    committees.docs.push(ended);

    const res = await call(getMahalluCommittee, admin);
    assert.equal(res.status, 200);
    assert.equal(res.body.data, null, 'no current committee: the form starts blank');

    const history = await call(getMahalluCommitteeHistory, admin);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.data.map((t: any) => String(t._id)), [String(ended._id)]);
  });

  test('a committee whose term runs today or later is still the current one', async () => {
    const running = current({ termEndDate: new Date(`${daysFromNow(2)}T00:00:00.000Z`) });
    committees.docs.push(running);
    const res = await call(getMahalluCommittee, admin);
    assert.equal(res.status, 200);
    assert.equal(String(res.body.data._id), String(running._id));
  });

  test('saving the current committee with an end date already passed is refused; today is fine', async () => {
    const body = (termEndDate: string) => ({
      name: 'New committee',
      termStartDate: daysFromNow(-30),
      termEndDate,
      officeBearers: [{ member: String(M1), role: 'President' }],
    });

    const past = await call(saveMahalluCommittee, { ...admin, body: body(daysFromNow(-2)) });
    assert.equal(past.status, 400);
    assert.match(past.body.message, /already passed/);
    assert.equal(committees.docs.length, 0);

    const later = await call(saveMahalluCommittee, { ...admin, body: body(daysFromNow(365)) });
    assert.equal(later.status, 200, JSON.stringify(later.body));
    assert.equal(committees.docs.length, 1);
  });

  test('a new term that has already ended is refused', async () => {
    committees.docs.push(current({ termEndDate: new Date(`${daysFromNow(10)}T00:00:00.000Z`) }));
    const res = await call(startNewMahalluTerm, {
      ...admin,
      body: { termStartDate: daysFromNow(-20), termEndDate: daysFromNow(-2), copyOfficeBearers: false },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /already passed/);
    assert.equal(committees.docs.filter((d: any) => d.kind === 'mahallu_past').length, 0);
  });
});
