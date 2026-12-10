import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Counter from '../models/Counter';
import Tenant from '../models/Tenant';
import { Varisangya, Zakat } from '../models/Collectible';
import Certificate from '../models/Certificate';
import Family from '../models/Family';
import { CounsellingCase, DisputeCase, InheritanceCase } from '../models/Counselling';
import { PettyCashTransaction } from '../models/PettyCash';
import { ZakatDistribution } from '../models/Zakat';
import SalaryPayment from '../models/SalaryPayment';
import { LedgerItem } from '../models/MasterAccount';
import {
  allocateNumber,
  listNumbering,
  peekNextNumber,
  previewFormat,
  reserveNumbers,
  resetFormat,
  saveFormat,
} from '../services/numberingService';
import { getNumbering, previewNumbering, resetNumbering, updateNumbering } from '../controllers/numberingController';
import { formatNumber, patternProblem, patternRegex, periodOf } from '../utils/numberPattern';
import { FakeStore, Installed, call, installFake, oid } from './support/fakeMongo';

/**
 * Per-Mahallu number formats (Settings > Numbering): patterns, restarts, continuing an existing series,
 * and the rule that a number is never handed out twice.
 */

// India time: 2026-12-10 12:00 IST, and the edges of the calendar and financial years.
const NOW = new Date('2026-12-10T06:30:00Z');
const LAST_MINUTE_OF_2026_IST = new Date('2026-12-31T18:29:00Z');
const FIRST_MINUTE_OF_2027_IST = new Date('2026-12-31T18:31:00Z');
const LAST_DAY_OF_FY_IST = new Date('2027-03-31T18:00:00Z');
const FIRST_DAY_OF_FY_IST = new Date('2027-03-31T18:31:00Z');

describe('number patterns', () => {
  test('every part is written as documented, in India time', () => {
    const ctx = { date: NOW, code: 'kmp-01' };
    assert.equal(formatNumber('{SEQ}', 7, ctx), '7');
    assert.equal(formatNumber('RCP/{FY}/{SEQ:4}', 7, ctx), 'RCP/2026-27/0007');
    assert.equal(formatNumber('{CODE}-{YYYY}{MM}-{SEQ:3}', 12345, ctx), 'kmp-01-202612-12345');
    assert.equal(formatNumber('V{YY}.{SEQ:2}', 3, ctx), 'V26.03');
    assert.equal(formatNumber('{YYYY}', 1, { date: FIRST_MINUTE_OF_2027_IST }), '2027', 'just after midnight IST is already the new year');
    assert.equal(formatNumber('{YYYY}', 1, { date: LAST_MINUTE_OF_2026_IST }), '2026');
    assert.equal(formatNumber('{FY}', 1, { date: LAST_DAY_OF_FY_IST }), '2026-27');
    assert.equal(formatNumber('{FY}', 1, { date: FIRST_DAY_OF_FY_IST }), '2027-28');
    assert.equal(formatNumber('{FY}', 1, { date: new Date('2099-06-01T00:00:00Z') }), '2099-00', 'the century rolls over');
  });

  test('the Mahallu code keeps only letters, digits and dashes', () => {
    assert.equal(formatNumber('{CODE}/{SEQ}', 1, { date: NOW, code: 'Kmp 01/x' }), 'Kmp01x/1');
  });

  test('bad patterns are explained', () => {
    const problem = (pattern: unknown, reset: unknown = 'never', rules = {}) => patternProblem(pattern, reset, rules);
    assert.match(problem('')!, /enter a pattern/);
    assert.match(problem('RCP-')!, /must contain \{SEQ\}/);
    assert.match(problem('{SEQ}-{SEQ}')!, /only once/);
    assert.match(problem('{SEQ}-{DD}')!, /\{DD\} is not a known part/);
    assert.match(problem('{YYYY:2}-{SEQ}')!, /cannot take a width/);
    assert.match(problem('{SEQ:12}')!, /between 1 and 9/);
    assert.match(problem('R {SEQ}', 'never', { allowSlash: true })!, /letters, digits and - _ \. \//);
    assert.match(problem('R#{SEQ}')!, /letters, digits and - _ \. between/);
    assert.match(problem('R{SEQ')!, /braces/);
    assert.match(problem('x'.repeat(38) + '{SEQ}')!, /40 characters/);
    assert.match(problem('{SEQ}', 'monthly')!, /when the numbering restarts/);
    assert.match(problem('R-{SEQ}', 'yearly')!, /add \{YYYY\} or \{YY\}/);
    assert.match(problem('R-{YYYY}-{SEQ}', 'financial_year')!, /add \{FY\}/);
    assert.match(problem('NK-{YYYY}-{SEQ}', 'yearly', { requireCode: true })!, /must include \{CODE\}/);
    assert.match(problem('NK/{CODE}/{SEQ}', 'never', { requireCode: true })!, /cannot contain \//);
    for (const ok of ['{SEQ}', 'RCP/{FY}/{SEQ:4}', 'V-{YY}-{SEQ}']) assert.equal(problem(ok, ok.includes('FY') ? 'financial_year' : 'never', { allowSlash: true }), null, ok);
    assert.equal(problem('R-{YY}{SEQ}', 'yearly'), null);
  });

  test('the matcher fixes only the parts that define the period', () => {
    const ctx = { date: NOW, code: 'K' };
    const never = patternRegex('R/{YYYY}/{SEQ:4}', 'never', ctx);
    assert.equal(never.exec('R/2019/0042')?.[1], '0042', 'a series that never restarts runs on across years');
    const yearly = patternRegex('R/{YYYY}/{SEQ:4}', 'yearly', ctx);
    assert.equal(yearly.exec('R/2019/0042'), null);
    assert.equal(yearly.exec('R/2026/0042')?.[1], '0042');
    const fy = patternRegex('{CODE}.{FY}.{SEQ}', 'financial_year', ctx);
    assert.equal(fy.exec('K.2026-27.9')?.[1], '9');
    assert.equal(fy.exec('K.2025-26.9'), null);
    assert.equal(fy.exec('X.2026-27.9'), null);
    assert.equal(patternRegex('{SEQ}', 'never', ctx).exec('1234567890'), null, 'never more than 9 digits');
    assert.equal(periodOf('never', NOW), '');
    assert.equal(periodOf('yearly', FIRST_MINUTE_OF_2027_IST), '2027');
    assert.equal(periodOf('financial_year', LAST_DAY_OF_FY_IST), 'FY2026');
    assert.equal(periodOf('financial_year', FIRST_DAY_OF_FY_IST), 'FY2027');
  });
});

describe('[isolated] numbering service', () => {
  const T1 = oid();
  const T2 = oid();
  let installs: Installed[] = [];
  let stores: Record<string, FakeStore> = {};

  beforeEach(() => {
    const models: Record<string, any> = {
      counter: Counter,
      varisangya: Varisangya,
      zakat: Zakat,
      certificate: Certificate,
      family: Family,
      counselling: CounsellingCase,
      dispute: DisputeCase,
      inheritance: InheritanceCase,
      pettyCash: PettyCashTransaction,
      distribution: ZakatDistribution,
      salary: SalaryPayment,
      ledgerItem: LedgerItem,
    };
    installs = [];
    stores = {};
    for (const [name, Model] of Object.entries(models)) {
      const installed = installFake(Model);
      installs.push(installed);
      stores[name] = installed.store;
    }
    const tenants = installFake(Tenant, [
      { _id: T1, name: 'Kottappuram', code: 'KMP' },
      { _id: T2, name: 'Beypore', code: 'BYP' },
    ]);
    installs.push(tenants);
    stores.tenant = tenants.store;
  });
  afterEach(() => installs.reverse().forEach((i) => i.restore()));

  const receipt = (tenantId: any, receiptNo: string) =>
    stores.varisangya.insert({ _id: oid(), tenantId, amount: 1, paymentDate: NOW, status: 'verified', receiptNo });
  const seq = (key: string) => stores.counter.docs.find((c) => c._id === key)?.seq;
  const ownFormat = (tenantId: any, series: string) => stores.tenant.docs.find((t) => String(t._id) === String(tenantId))?.settings?.numbering?.[series];

  test('a Mahallu that never set a format keeps today\'s numbers and counters', async () => {
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), '14001');
    assert.equal(seq(`receipt:varisangya:${T1}`), 14001);
    assert.equal(await allocateNumber('family_id', String(T1), { now: NOW }), 'FID1');
    assert.equal(await allocateNumber('counselling_case', String(T1), { now: NOW }), 'CNS-0001');
    assert.equal(await allocateNumber('nikah_certificate', String(T1), { now: NOW }), 'NK-2026-0001');
    assert.equal(seq('cert:nikah:2026'), 1, 'the default certificate counter is still the shared one');
    assert.equal(await allocateNumber('petty_cash_voucher', String(T1), { now: NOW }), 'PC-0001');
    assert.equal(await allocateNumber('salary_voucher', String(T1), { now: NOW }), 'SAL-0001');
  });

  test('changing the pattern continues the series where it was (14023 -> VR-14024)', async () => {
    receipt(T1, '14023');
    stores.counter.insert({ _id: `receipt:varisangya:${T1}`, seq: 14023 });
    const saved = await saveFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ}', reset: 'never' }, undefined, NOW);
    assert.equal(saved.custom, true);
    assert.equal(saved.nextFormatted, 'VR-14024');
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'VR-14024');
    assert.deepEqual({ ...ownFormat(T1, 'varisangya_receipt'), updatedAt: undefined }, { pattern: 'VR-{SEQ}', reset: 'never', updatedAt: undefined });
    assert.equal(await allocateNumber('varisangya_receipt', String(T2), { now: NOW }), '14001', 'another Mahallu is untouched');
  });

  test('a new pattern continues from the numbers already written in it', async () => {
    receipt(T1, 'RCP/2026-27/0040');
    receipt(T1, 'RCP/2026-27/0041');
    receipt(T1, 'RCP/2025-26/0900'); // last financial year: a restarting series does not continue it
    await saveFormat('varisangya_receipt', String(T1), { pattern: 'RCP/{FY}/{SEQ:4}', reset: 'financial_year' }, undefined, NOW);
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'RCP/2026-27/0042');
  });

  test('a chosen next number is used, and cannot go back over numbers already used', async () => {
    receipt(T1, 'VR-0007');
    const tooLow = await previewFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ:4}', reset: 'never', next: 7 }, NOW);
    assert.equal(tooLow.problem, 'VR-0007 is already used. Please start from 8 or higher.');
    await assert.rejects(
      () => saveFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ:4}', reset: 'never', next: 7 }, undefined, NOW),
      (e: any) => e.statusCode === 400 && /already used/.test(e.message)
    );
    assert.equal(ownFormat(T1, 'varisangya_receipt'), undefined, 'nothing saved when the next number is refused');

    const ok = await previewFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ:4}', reset: 'never', next: 500 }, NOW);
    assert.deepEqual(ok, { problem: null, next: 500, minNext: 8, nextFormatted: 'VR-0500' });
    await saveFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ:4}', reset: 'never', next: 500 }, undefined, NOW);
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'VR-0500');
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'VR-0501');
    for (const next of [0, -1, 1.5, 'abc', 1_000_000_000]) {
      const check = await previewFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ:4}', reset: 'never', next }, NOW);
      assert.match(check.problem!, /whole number/, String(next));
    }
  });

  test('a restarting series starts again from 1 in the new year or financial year', async () => {
    await saveFormat('zakat_receipt', String(T1), { pattern: 'Z{YY}-{SEQ}', reset: 'yearly' }, undefined, NOW);
    assert.equal(await allocateNumber('zakat_receipt', String(T1), { now: LAST_MINUTE_OF_2026_IST }), 'Z26-1');
    assert.equal(await allocateNumber('zakat_receipt', String(T1), { now: LAST_MINUTE_OF_2026_IST }), 'Z26-2');
    assert.equal(await allocateNumber('zakat_receipt', String(T1), { now: FIRST_MINUTE_OF_2027_IST }), 'Z27-1');

    await saveFormat('petty_cash_voucher', String(T1), { pattern: 'PC/{FY}/{SEQ:3}', reset: 'financial_year' }, undefined, NOW);
    assert.equal(await allocateNumber('petty_cash_voucher', String(T1), { now: LAST_DAY_OF_FY_IST }), 'PC/2026-27/001');
    assert.equal(await allocateNumber('petty_cash_voucher', String(T1), { now: FIRST_DAY_OF_FY_IST }), 'PC/2027-28/001');
    assert.equal(await allocateNumber('petty_cash_voucher', String(T1), { now: LAST_DAY_OF_FY_IST }), 'PC/2026-27/002');
  });

  test('a number already in use is skipped: the counter jumps past it', async () => {
    await saveFormat('varisangya_receipt', String(T1), { pattern: 'R-{SEQ}', reset: 'never', next: 1 }, undefined, NOW);
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) receipt(T1, `R-${n}`); // typed by hand meanwhile
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'R-13');
    const parallel = await Promise.all(Array.from({ length: 20 }, () => allocateNumber('varisangya_receipt', String(T1), { now: NOW })));
    assert.equal(new Set(parallel).size, 20);
  });

  test('going back to the default continues after the highest number in the default format', async () => {
    receipt(T1, '14023');
    stores.counter.insert({ _id: `receipt:varisangya:${T1}`, seq: 14023 });
    await saveFormat('varisangya_receipt', String(T1), { pattern: 'VR-{SEQ}', reset: 'never', next: 1 }, undefined, NOW);
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), 'VR-1');
    const back = await resetFormat('varisangya_receipt', String(T1), NOW);
    assert.equal(back.custom, false);
    assert.equal(back.nextFormatted, '14024');
    assert.equal(await allocateNumber('varisangya_receipt', String(T1), { now: NOW }), '14024');
    assert.equal(ownFormat(T1, 'varisangya_receipt'), undefined);
  });

  test('saving the default format again is the same as going back to it', async () => {
    const saved = await saveFormat('family_id', String(T1), { pattern: 'FID{SEQ}', reset: 'never' }, undefined, NOW);
    assert.equal(saved.custom, false);
    assert.equal(ownFormat(T1, 'family_id'), undefined);
  });

  test('checking the default format shows where it really continues (receipts start at 14001)', async () => {
    const check = await previewFormat('varisangya_receipt', String(T1), { pattern: '{SEQ}', reset: 'never' }, NOW);
    assert.deepEqual(check, { problem: null, next: 14001, minNext: 1, nextFormatted: '14001' });
  });

  test('a Mahallu certificate format must carry its code and runs on its own counter', async () => {
    await assert.rejects(
      () => saveFormat('nikah_certificate', String(T1), { pattern: 'NK-{YYYY}-{SEQ:4}', reset: 'yearly' }, undefined, NOW),
      /must include \{CODE\}/
    );
    await saveFormat('nikah_certificate', String(T1), { pattern: 'NK-{CODE}-{YYYY}-{SEQ:3}', reset: 'yearly' }, undefined, NOW);
    assert.equal(await allocateNumber('nikah_certificate', String(T1), { now: NOW }), 'NK-KMP-2026-001');
    assert.equal(seq(`cert:nikah:${T1}:2026`), 1);
    assert.equal(await allocateNumber('nikah_certificate', String(T2), { now: NOW }), 'NK-2026-0001', 'others keep the shared default');
    assert.equal(seq('cert:nikah:2026'), 1);
  });

  test('a certificate number taken by ANY Mahallu is skipped', async () => {
    stores.certificate.insert({ _id: oid(), tenantId: T2, certificateNo: 'NK-KMP-2026-001', type: 'nikah' });
    await saveFormat('nikah_certificate', String(T1), { pattern: 'NK-{CODE}-{YYYY}-{SEQ:3}', reset: 'yearly' }, undefined, NOW);
    assert.equal(await allocateNumber('nikah_certificate', String(T1), { now: NOW }), 'NK-KMP-2026-002');
  });

  test('bulk import reserves a block in the Mahallu\'s family id format', async () => {
    await saveFormat('family_id', String(T1), { pattern: 'KMP-{SEQ:3}', reset: 'never' }, undefined, NOW);
    assert.deepEqual(await reserveNumbers('family_id', String(T1), 3, { now: NOW }), ['KMP-001', 'KMP-002', 'KMP-003']);
    stores.family.insert({ _id: oid(), tenantId: T1, houseName: 'H', mahallId: 'KMP-005' });
    // 004-006 overlaps the id typed by hand: that whole block is discarded for the next one
    assert.deepEqual(await reserveNumbers('family_id', String(T1), 3, { now: NOW }), ['KMP-007', 'KMP-008', 'KMP-009']);
  });

  test('peeking does not use a number up', async () => {
    await saveFormat('ledger_voucher', String(T1), { pattern: 'JV/{YYYY}/{SEQ:4}', reset: 'yearly' }, undefined, NOW);
    assert.equal(await peekNextNumber('ledger_voucher', String(T1), { now: NOW }), 'JV/2026/0001');
    assert.equal(await peekNextNumber('ledger_voucher', String(T1), { now: NOW }), 'JV/2026/0001');
    assert.equal(await allocateNumber('ledger_voucher', String(T1), { now: NOW }), 'JV/2026/0001');
    assert.equal(await peekNextNumber('ledger_voucher', String(T1), { now: NOW }), 'JV/2026/0002');
  });

  test('a format edited by hand into something invalid is ignored rather than used', async () => {
    stores.tenant.docs[0].settings = { numbering: { family_id: { pattern: 'no running number', reset: 'never' } } };
    const original = console.warn;
    console.warn = () => undefined;
    try {
      assert.equal(await allocateNumber('family_id', String(T1), { now: NOW }), 'FID1');
    } finally {
      console.warn = original;
    }
  });

  test('the list shows every series with its format and next number', async () => {
    await saveFormat('salary_voucher', String(T1), { pattern: 'SAL/{FY}/{SEQ:3}', reset: 'financial_year', next: 25 }, undefined, NOW);
    const { code, series } = await listNumbering(String(T1), NOW);
    assert.equal(code, 'KMP');
    assert.equal(series.length, 13);
    const salary = series.find((s) => s.id === 'salary_voucher')!;
    assert.equal(salary.custom, true);
    assert.equal(salary.nextFormatted, 'SAL/2026-27/025');
    assert.equal(salary.defaultPattern, 'SAL-{SEQ:4}');
    const receipts = series.find((s) => s.id === 'varisangya_receipt')!;
    assert.deepEqual([receipts.custom, receipts.pattern, receipts.nextFormatted], [false, '{SEQ}', '14001']);
    assert.equal(series.find((s) => s.id === 'noc_certificate')!.requiresCode, true);
  });

  describe('endpoints', () => {
    const admin = { tenantId: String(T1), user: { _id: oid(), role: 'mahall' } };

    test('list, preview, save and reset', async () => {
      const list = await call(getNumbering, admin);
      assert.equal(list.status, 200);
      assert.equal(list.body.data.series.length, 13);

      const preview = await call(previewNumbering, { ...admin, params: { series: 'family_id' }, body: { pattern: ' F-{SEQ:4} ', reset: 'never' } });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.data.nextFormatted, 'F-0001', 'the pattern is trimmed');

      const saved = await call(updateNumbering, { ...admin, params: { series: 'family_id' }, body: { pattern: 'F-{SEQ:4}', reset: 'never', next: 10 } });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.data.nextFormatted, 'F-0010');
      assert.equal(String(ownFormat(T1, 'family_id').updatedBy), String(admin.user._id));

      const reset = await call(resetNumbering, { ...admin, params: { series: 'family_id' } });
      assert.equal(reset.status, 200);
      assert.equal(reset.body.data.custom, false);
    });

    test('bad input answers 400 / 404 and saves nothing', async () => {
      const bad = await call(updateNumbering, { ...admin, params: { series: 'family_id' }, body: { pattern: 'F-', reset: 'never' } });
      assert.equal(bad.status, 400);
      assert.match(bad.body.message, /\{SEQ\}/);
      assert.equal((await call(updateNumbering, { ...admin, params: { series: 'nope' }, body: { pattern: '{SEQ}', reset: 'never' } })).status, 404);
      assert.equal((await call(getNumbering, { isSuperAdmin: true, user: { role: 'super_admin' } })).status, 400, 'a super admin must pick a Mahallu');
      assert.equal(ownFormat(T1, 'family_id'), undefined);
    });
  });
});
