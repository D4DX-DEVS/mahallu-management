import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVarisangya,
  updateVarisangya,
  getAllVarisangyas,
  getFamilyDues,
  listPersonalPlans,
  savePersonalPlan,
  removePersonalPlan,
} from '../controllers/collectibleController';
import { requestVarisangyaPayment, getOwnVarisangya } from '../controllers/memberUserController';
import { computeFamilyDues, computeMemberDues } from '../services/varisangyaNotificationService';
import {
  amountAfterYear,
  amountForYear,
  coverageOf,
  currentMonthKey,
  monthKeyOf,
  parsePeriod,
  yearStanding,
} from '../utils/varisangyaPeriod';
import { call, oid } from './support/fakeMongo';
import { makeWorld, World } from './support/collectiblesWorld';

// One root suite so this file's stubs never leak into other suites in the single `npm test` process.
describe('[isolated] varisangya periods, advance / arrears and personal varisangya', () => {
  describe('month helpers', () => {
    test('a payment month is the IST month (00:30 IST on 1 Jan is January, not December)', () => {
      assert.equal(monthKeyOf(new Date('2025-12-31T19:00:00.000Z')), '2026-01');
      assert.equal(monthKeyOf(new Date('2026-03-15T00:00:00.000Z')), '2026-03');
    });

    test('coverage: regular, advance, arrears, mixed', () => {
      const june = new Date('2026-06-10T00:00:00.000Z');
      assert.equal(coverageOf('2026-06', '2026-06', june), 'regular');
      assert.equal(coverageOf('2026-06', '2026-12', june), 'advance');
      assert.equal(coverageOf('2026-01', '2026-06', june), 'arrears');
      assert.equal(coverageOf('2026-01', '2026-12', june), 'mixed');
    });

    test('parsePeriod: both or neither, in order, at most 60 months', () => {
      assert.equal(parsePeriod(undefined, ''), null);
      assert.ok('error' in (parsePeriod('2026-01', undefined) as any));
      assert.ok('error' in (parsePeriod('2026-13', '2026-12') as any));
      assert.ok('error' in (parsePeriod('2026-05', '2026-04') as any));
      assert.ok('error' in (parsePeriod('2020-01', '2025-01') as any)); // 61 months
      assert.deepEqual(parsePeriod('2026-01', '2026-12'), { periodFrom: '2026-01', periodTo: '2026-12', periodMonths: 12 });
    });

    test('amountForYear spreads a period evenly; a payment without months belongs to its payment year', () => {
      const dec = new Date('2025-12-20T00:00:00.000Z');
      // paid in December 2025 for July 2025 .. June 2026: half belongs to each year
      assert.equal(amountForYear({ amount: 1200, paymentDate: dec, periodFrom: '2025-07', periodTo: '2026-06' }, 2025), 600);
      assert.equal(amountForYear({ amount: 1200, paymentDate: dec, periodFrom: '2025-07', periodTo: '2026-06' }, 2026), 600);
      // a whole next year paid in advance belongs to next year only
      assert.equal(amountForYear({ amount: 1200, paymentDate: dec, periodFrom: '2026-01', periodTo: '2026-12' }, 2025), 0);
      assert.equal(amountForYear({ amount: 1200, paymentDate: dec, periodFrom: '2026-01', periodTo: '2026-12' }, 2026), 1200);
      // no months: the payment date decides
      assert.equal(amountForYear({ amount: 300, paymentDate: dec }, 2025), 300);
      assert.equal(amountForYear({ amount: 300, paymentDate: dec }, 2026), 0);
    });

    test('yearStanding: due, advance and paid-through for the current, a past and a future year', () => {
      const now = new Date('2026-04-15T06:00:00.000Z'); // April 2026
      const april = yearStanding(100, 2026, 600, { now });
      assert.equal(april.monthsDue, 4);
      assert.equal(april.expectedAmount, 400);
      assert.equal(april.dueAmount, 0);
      assert.equal(april.advanceAmount, 200);
      assert.equal(april.paidMonths, 6);
      assert.equal(april.paidThrough, '2026-06');

      const past = yearStanding(100, 2025, 900, { now });
      assert.equal(past.monthsDue, 12);
      assert.equal(past.dueAmount, 300);
      assert.equal(past.paidThrough, '2025-09');

      const future = yearStanding(100, 2027, 1200, { now });
      assert.equal(future.monthsDue, 0);
      assert.equal(future.dueAmount, 0);
      assert.equal(future.advanceAmount, 1200);
      assert.equal(future.paidThrough, '2027-12');

      // a person whose own varisangya starts in March is billed from March only
      const fromMarch = yearStanding(50, 2026, 0, { now, startKey: '2026-03' });
      assert.equal(fromMarch.monthsDue, 2);
      assert.equal(fromMarch.dueAmount, 100);
    });

    test('money paid ahead into later years: advance and paid-through while the year runs, never for a past year', () => {
      // Dec 2026 - Nov 2027 at 150 a month, paid in December 2026
      const payment = { amount: 1800, paymentDate: new Date('2026-12-21T06:00:00.000Z'), periodFrom: '2026-12', periodTo: '2027-11' };
      assert.equal(amountForYear(payment, 2026), 150);
      assert.equal(amountAfterYear(payment, 2026), 1650);
      assert.equal(amountAfterYear(payment, 2027), 0);
      assert.equal(amountAfterYear({ amount: 300, paymentDate: new Date('2026-12-21T06:00:00.000Z') }, 2025), 0, 'no months: never ahead');

      const now = new Date('2026-12-21T06:00:00.000Z');
      const dec = yearStanding(150, 2026, 150, { now, startKey: '2026-12', paidAfter: 1650 });
      assert.equal(dec.dueAmount, 0);
      assert.equal(dec.advanceAmount, 1650);
      assert.equal(dec.paidThrough, '2027-11');

      // this year not fully paid: the later money is still shown as advance, but paid-through stops at the gap
      const gap = yearStanding(100, 2026, 300, { now, paidAfter: 500 });
      assert.equal(gap.dueAmount, 900);
      assert.equal(gap.advanceAmount, 500);
      assert.equal(gap.paidThrough, '2026-03');

      const past = yearStanding(100, 2025, 1200, { now, paidAfter: 500 });
      assert.equal(past.advanceAmount, 0);
      assert.equal(past.paidThrough, '2025-12');
    });
  });

  describe('with a Mahallu', () => {
    let world: World;
    const thisYear = Number(currentMonthKey().slice(0, 4));
    const monthNow = Number(currentMonthKey().slice(5, 7));
    const key = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
    const midMonth = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 15));

    beforeEach(() => {
      world = makeWorld();
      // The Mahallu's own grades (what the CMS stores on a family) and a global grade under a code.
      const tenant = world.stores.tenant.docs.find((t) => String(t._id) === String(world.ids.tenantA))!;
      tenant.settings = { varisangyaAmount: 10, varisangyaGrades: [{ name: 'Grade A', amount: 100 }, { name: 'Grade B', amount: 50 }] };
      world.stores.categoryValue.insert({ categoryKey: 'varisangya_grade', code: 'global_c', label: 'C', amount: 30, status: 'active' });
    });
    afterEach(() => world.restore());

    const family = () => world.stores.family.docs.find((f) => String(f._id) === String(world.ids.familyA))!;
    const member = (id: any) => world.stores.member.docs.find((m) => String(m._id) === String(id))!;
    const seed = (over: Record<string, any>) =>
      world.stores.varisangya.insert({ _id: oid(), tenantId: world.ids.tenantA, amount: 100, status: 'verified', source: 'admin', ...over });

    describe('grade amounts', () => {
      test("the family's grade name is looked up in the Mahallu's own grades first", async () => {
        family().varisangyaGrade = 'Grade A';
        const [due] = await computeFamilyDues(world.ids.tenantA);
        assert.equal(due.monthlyAmount, 100);
      });
      test('then the global grade list by code, then the default amount', async () => {
        family().varisangyaGrade = 'global_c';
        assert.equal((await computeFamilyDues(world.ids.tenantA))[0].monthlyAmount, 30);
        family().varisangyaGrade = 'Unknown';
        assert.equal((await computeFamilyDues(world.ids.tenantA))[0].monthlyAmount, 10);
      });
    });

    describe('creating and editing payments with months', () => {
      test('months covered and the coverage are stored; a bad period is refused', async () => {
        const res = await call(createVarisangya, {
          ...world.asAdmin(),
          body: { familyId: String(world.ids.familyA), amount: 1200, paymentDate: '2026-01-05', periodFrom: '2026-01', periodTo: '2026-12' },
        });
        assert.equal(res.status, 201);
        const row = world.stores.varisangya.docs[0];
        assert.equal(row.periodFrom, '2026-01');
        assert.equal(row.periodTo, '2026-12');
        assert.equal(row.periodMonths, 12);
        assert.equal(row.coverage, 'advance');
        assert.equal(row.status, 'verified');

        const bad = await call(createVarisangya, {
          ...world.asAdmin(),
          body: { familyId: String(world.ids.familyA), amount: 100, paymentDate: '2026-01-05', periodFrom: '2026-05' },
        });
        assert.equal(bad.status, 400);
        assert.equal(world.stores.varisangya.docs.length, 1);
      });

      test('a whole year paid in December is arrears; changing the months recomputes it', async () => {
        await call(createVarisangya, {
          ...world.asAdmin(),
          body: { familyId: String(world.ids.familyA), amount: 1200, paymentDate: '2026-12-20', periodFrom: '2026-01', periodTo: '2026-12' },
        });
        const row = world.stores.varisangya.docs[0];
        assert.equal(row.coverage, 'arrears');

        const res = await call(updateVarisangya, {
          ...world.asAdmin(),
          params: { id: String(row._id) },
          body: { periodFrom: '2027-01', periodTo: '2027-12' },
        });
        assert.equal(res.status, 200);
        const after = world.stores.varisangya.docs[0];
        assert.equal(after.periodFrom, '2027-01');
        assert.equal(after.coverage, 'advance');
        assert.equal(after.amount, 1200, 'money untouched');
      });

      test('the list filters advance / arrears payments', async () => {
        seed({ familyId: world.ids.familyA, paymentDate: midMonth(2026, 3), periodFrom: '2026-03', periodTo: '2026-03', coverage: 'regular' });
        seed({ familyId: world.ids.familyA, paymentDate: midMonth(2026, 3), periodFrom: '2026-03', periodTo: '2026-12', coverage: 'advance' });
        seed({ familyId: world.ids.familyA, paymentDate: midMonth(2026, 3), periodFrom: '2026-01', periodTo: '2026-03', coverage: 'arrears' });
        seed({ familyId: world.ids.familyA, paymentDate: midMonth(2026, 3) });

        const special = await call(getAllVarisangyas, { ...world.asAdmin(), query: { coverage: 'special' } });
        assert.equal(special.body.data.length, 2);
        const advance = await call(getAllVarisangyas, { ...world.asAdmin(), query: { coverage: 'advance' } });
        assert.equal(advance.body.data.length, 1);
        const bad = await call(getAllVarisangyas, { ...world.asAdmin(), query: { coverage: 'nonsense' } });
        assert.equal(bad.status, 400);
      });
    });

    describe('family dues follow the months a payment covers', () => {
      beforeEach(() => {
        family().varisangyaGrade = 'Grade A'; // 100 a month
      });

      test('a payment made last year for this year counts this year; one made this year for next year does not', async () => {
        seed({ familyId: world.ids.familyA, amount: 1200, paymentDate: midMonth(thisYear - 1, 12), periodFrom: key(thisYear, 1), periodTo: key(thisYear, 12) });
        seed({ familyId: world.ids.familyA, amount: 500, paymentDate: midMonth(thisYear, 1), periodFrom: key(thisYear + 1, 1), periodTo: key(thisYear + 1, 5) });

        const [due] = await computeFamilyDues(world.ids.tenantA);
        assert.equal(due.year, thisYear);
        assert.equal(due.paidAmount, 1200);
        assert.equal(due.dueAmount, 0);
        assert.equal(due.advanceAmount, 1200 - 100 * monthNow + 500, 'next year\'s money is paid in advance too');
        assert.equal(due.paidThrough, key(thisYear + 1, 5));

        const [last] = await computeFamilyDues(world.ids.tenantA, { year: thisYear - 1 });
        assert.equal(last.paidAmount, 0, 'the advance does not settle last year');
        assert.equal(last.dueAmount, 1200);

        const [next] = await computeFamilyDues(world.ids.tenantA, { year: thisYear + 1 });
        assert.equal(next.paidAmount, 500);
        assert.equal(next.dueAmount, 0);
        assert.equal(next.paidThrough, key(thisYear + 1, 5));
      });

      test('last year paid late (arrears, this year) settles last year', async () => {
        seed({ familyId: world.ids.familyA, amount: 1200, paymentDate: midMonth(thisYear, 1), periodFrom: key(thisYear - 1, 1), periodTo: key(thisYear - 1, 12) });
        const [last] = await computeFamilyDues(world.ids.tenantA, { year: thisYear - 1 });
        assert.equal(last.dueAmount, 0);
        const [now] = await computeFamilyDues(world.ids.tenantA);
        assert.equal(now.paidAmount, 0);
        assert.equal(now.dueAmount, 100 * monthNow);
      });

      test('older payments without months still count by their payment year, and pending ones never count', async () => {
        seed({ familyId: world.ids.familyA, amount: 250, paymentDate: midMonth(thisYear, 1) });
        seed({ familyId: world.ids.familyA, amount: 999, paymentDate: midMonth(thisYear, 1), status: 'pending' });
        seed({ familyId: world.ids.familyA, amount: 999, paymentDate: midMonth(thisYear, 1), periodFrom: key(thisYear, 1), periodTo: key(thisYear, 1), status: 'rejected' });
        const [due] = await computeFamilyDues(world.ids.tenantA);
        assert.equal(due.paidAmount, 250);
      });

      test('GET /dues takes a year and reports the advance total', async () => {
        seed({ familyId: world.ids.familyA, amount: 1200, paymentDate: midMonth(thisYear, 1), periodFrom: key(thisYear, 1), periodTo: key(thisYear, 12) });
        const res = await call(getFamilyDues, { ...world.asAdmin(), query: { year: String(thisYear) } });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.summary.year, thisYear);
        assert.equal(res.body.data.summary.totalAdvance, 1200 - 100 * monthNow);
        const bad = await call(getFamilyDues, { ...world.asAdmin(), query: { year: '1999' } });
        assert.equal(bad.status, 400);
      });
    });

    describe('personal varisangya', () => {
      test('set up with a grade or a custom amount; unknown grade, no grade/amount and another Mahallu are refused', async () => {
        const id = String(world.ids.memberA1);
        assert.equal((await call(savePersonalPlan, { ...world.asAdmin(), params: { memberId: id }, body: {} })).status, 400);
        assert.equal((await call(savePersonalPlan, { ...world.asAdmin(), params: { memberId: id }, body: { grade: 'Nope' } })).status, 400);
        assert.equal(
          (await call(savePersonalPlan, { ...world.asAdmin(), params: { memberId: String(world.ids.memberB1) }, body: { amount: 10 } })).status,
          404
        );

        const byGrade = await call(savePersonalPlan, { ...world.asAdmin(), params: { memberId: id }, body: { grade: 'Grade B', from: '2026-03' } });
        assert.equal(byGrade.status, 200);
        assert.equal(byGrade.body.data.monthlyAmount, 50);
        assert.deepEqual(
          { enabled: member(id).personalVarisangya.enabled, grade: member(id).personalVarisangya.grade, from: member(id).personalVarisangya.from },
          { enabled: true, grade: 'Grade B', from: '2026-03' }
        );

        const byAmount = await call(savePersonalPlan, { ...world.asAdmin(), params: { memberId: id }, body: { amount: 75 } });
        assert.equal(byAmount.body.data.monthlyAmount, 75);
        assert.equal(member(id).personalVarisangya.from, currentMonthKey(), 'first month defaults to this month');

        const list = await call(listPersonalPlans, { ...world.asAdmin(), query: {} });
        assert.equal(list.body.data.length, 1);
        assert.equal(list.body.data[0].memberId, id);

        assert.equal((await call(removePersonalPlan, { ...world.asAdmin(), params: { memberId: id } })).status, 200);
        assert.equal(member(id).personalVarisangya, undefined);
        assert.equal((await call(listPersonalPlans, { ...world.asAdmin(), query: {} })).body.data.length, 0);
      });

      test("person dues: billed from the first month, only the person's own payments count", async () => {
        member(world.ids.memberA1).status = 'active';
        member(world.ids.memberA1).personalVarisangya = { enabled: true, amount: 50, from: key(thisYear, 1) };
        // the person's own payment (member id only) and a family payment the same person submitted
        seed({ memberId: world.ids.memberA1, amount: 100, paymentDate: midMonth(thisYear, 1), periodFrom: key(thisYear, 1), periodTo: key(thisYear, 2) });
        seed({ memberId: world.ids.memberA1, familyId: world.ids.familyA, amount: 400, paymentDate: midMonth(thisYear, 1) });

        const [due] = await computeMemberDues(world.ids.tenantA);
        assert.equal(due.memberId, String(world.ids.memberA1));
        assert.equal(due.monthlyAmount, 50);
        assert.equal(due.paidAmount, 100);
        assert.equal(due.expectedAmount, 50 * monthNow);
        assert.equal(due.paidThrough, key(thisYear, 2));

        const famDue = (await computeFamilyDues(world.ids.tenantA))[0];
        assert.equal(famDue.paidAmount, 400, 'the family payment stays family money');

        const res = await call(getFamilyDues, { ...world.asAdmin(), query: { type: 'member' } });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.dues.length, 1);
        assert.equal(res.body.data.summary.type, 'member');
      });

      test('a person who passed away or was removed is not billed', async () => {
        member(world.ids.memberA1).status = 'active';
        member(world.ids.memberA1).isDead = true;
        member(world.ids.memberA1).personalVarisangya = { enabled: true, amount: 50, from: key(thisYear, 1) };
        assert.equal((await computeMemberDues(world.ids.tenantA)).length, 0);
      });

      test('member app: paying the personal varisangya needs a plan, and then carries no family id', async () => {
        const asMember = { user: { role: 'member', memberId: world.ids.memberA1 } };
        const body = { amount: 50, paymentDate: '2026-01-05', payFor: 'personal', periodFrom: '2026-01', periodTo: '2026-01' };
        const refused = await call(requestVarisangyaPayment, { ...asMember, body });
        assert.equal(refused.status, 400);

        member(world.ids.memberA1).personalVarisangya = { enabled: true, amount: 50, from: '2026-01' };
        const ok = await call(requestVarisangyaPayment, { ...asMember, body });
        assert.equal(ok.status, 201);
        const row = world.stores.varisangya.docs[0];
        assert.equal(row.familyId, undefined);
        assert.equal(String(row.memberId), String(world.ids.memberA1));
        assert.equal(row.status, 'pending');
        assert.equal(row.periodFrom, '2026-01');

        const family = await call(requestVarisangyaPayment, {
          ...asMember,
          body: { amount: 100, paymentDate: '2026-01-05', periodFrom: '2026-01', periodTo: '2026-03' },
        });
        assert.equal(family.status, 201);
        const famRow = world.stores.varisangya.docs[1];
        assert.equal(String(famRow.familyId), String(world.ids.familyA));
        assert.equal(famRow.coverage, 'advance');
      });

      test('member app: the varisangya view includes where the family stands', async () => {
        family().varisangyaGrade = 'Grade A';
        const res = await call(getOwnVarisangya, { user: { role: 'member', memberId: world.ids.memberA1 }, query: {} });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.dues.family.monthlyAmount, 100);
        assert.equal(res.body.data.dues.personal, null);
      });
    });
  });
});
