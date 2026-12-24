/**
 * Which new families wait for approval, and how the approval page finds them.
 *
 * A family saved from the form used to be 'pending' whoever entered it, while the approval page asked for
 * 'unapproved' only: such a family was never listed there, and its head could not add members.
 *
 *   npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import Family from '../models/Family';
import Member from '../models/Member';
import Counter from '../models/Counter';
import Tenant from '../models/Tenant';
import { createFamily, getAllFamilies, updateFamily } from '../controllers/familyController';
import { call, installFake, oid } from './support/fakeMongo';

const TENANT = oid();

const as = (role: string, body: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  tenantId: String(TENANT),
  user: { _id: oid(), role, tenantId: TENANT, instituteId: oid() },
  body: { houseName: 'New House', ...body },
  ...extra,
});

const withFamilies = async (seed: any[], run: (families: any) => Promise<void>) => {
  const fakes = [installFake(Family, seed), installFake(Member), installFake(Counter), installFake(Tenant, [{ _id: TENANT, status: 'active' }])];
  try {
    await run(fakes[0]);
  } finally {
    fakes.forEach((f) => f.restore());
  }
};

const statusOf = async (req: any) => {
  const reply = await call(createFamily, req);
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.status;
};

test('a family the Mahallu admin or super admin enters is approved at once', async () => {
  await withFamilies([], async () => {
    assert.equal(await statusOf(as('mahall')), 'approved');
    assert.equal(await statusOf(as('super_admin', {}, { isSuperAdmin: true })), 'approved');
    assert.equal(await statusOf(as('mahall', { status: 'pending' })), 'pending', 'the admin may still hold one back');
  });
});

test('a family a survey or institute user registers waits, even when the request says approved', async () => {
  await withFamilies([], async () => {
    for (const role of ['survey', 'institute']) {
      assert.equal(await statusOf(as(role)), 'pending');
      assert.equal(await statusOf(as(role, { status: 'approved' })), 'pending');
    }
  });
});

test('only an admin can approve a family or change its status', async () => {
  const id = oid();
  const seed = () => [{ _id: id, tenantId: TENANT, houseName: 'Survey House', mahallId: 'FID1', status: 'pending' }];
  const edit = (role: string, body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    call(updateFamily, { ...as(role, {}, extra), params: { id: String(id) }, body });

  for (const role of ['survey', 'institute']) {
    await withFamilies(seed(), async (families) => {
      for (const status of ['approved', 'unapproved']) {
        const reply = await edit(role, { houseName: 'Renamed', status });
        assert.equal(reply.status, 403, `${role} ${status}`);
        assert.match(reply.body.message, /Only the Mahallu admin/);
      }
      assert.deepEqual([families.store.docs[0].status, families.store.docs[0].houseName], ['pending', 'Survey House'], 'nothing was saved');

      // Their other edits still work, with or without the unchanged status (the previous Edit form sends it).
      assert.equal((await edit(role, { houseName: 'Renamed' })).status, 200);
      assert.equal((await edit(role, { houseName: 'Renamed again', status: 'pending' })).status, 200);
      assert.deepEqual([families.store.docs[0].status, families.store.docs[0].houseName], ['pending', 'Renamed again']);
    });
  }

  for (const [role, extra] of [['mahall', {}], ['super_admin', { isSuperAdmin: true }]] as const) {
    await withFamilies(seed(), async (families) => {
      assert.equal((await edit(role, { status: 'approved' }, extra)).status, 200, role);
      assert.equal(families.store.docs[0].status, 'approved');
    });
  }
});

test('a survey user cannot take an approved family back to pending', async () => {
  const id = oid();
  await withFamilies([{ _id: id, tenantId: TENANT, houseName: 'House', mahallId: 'FID1', status: 'approved' }], async (families) => {
    const reply = await call(updateFamily, { ...as('survey'), params: { id: String(id) }, body: { status: 'pending' } });
    assert.equal(reply.status, 403);
    assert.equal(families.store.docs[0].status, 'approved');
  });
});

test('the list takes one status or several', async () => {
  const seed = ['approved', 'pending', 'unapproved'].map((status, i) => ({ _id: oid(), tenantId: TENANT, houseName: status, mahallId: `FID${i + 1}`, status }));
  await withFamilies(seed, async () => {
    const list = async (query: Record<string, unknown>) => {
      const reply = await call(getAllFamilies, { ...as('mahall'), query });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      return reply.body.data.map((f: any) => f.houseName).sort();
    };
    assert.deepEqual(await list({ status: 'pending,unapproved' }), ['pending', 'unapproved']);
    assert.deepEqual(await list({ status: 'approved' }), ['approved']);
    assert.deepEqual(await list({}), ['approved', 'pending', 'unapproved']);
  });
});
