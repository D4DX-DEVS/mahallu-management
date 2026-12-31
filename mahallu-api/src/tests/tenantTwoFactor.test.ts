import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import Tenant from '../models/Tenant';
import User from '../models/User';
import { disableTenantTwoFactor, getAllTenants } from '../controllers/tenantController';

// Wrapped in one root suite so the stubs installed by this file's hooks only apply to its own tests
// when every suite is imported into the single `npm test` process.
describe('[isolated] tenantTwoFactor', () => {

/**
 * Two-factor is a per-account switch, and its OTP goes out over WhatsApp. The super admin needs to
 * see which Mahallus have it on, and to turn it off for one that cannot receive the code.
 */
const original = {
  find: Tenant.find,
  countDocuments: Tenant.countDocuments,
  findById: Tenant.findById,
  distinct: User.distinct,
  aggregate: User.aggregate,
  updateMany: User.updateMany,
};

const tenants = ['t1', 't2'].map((id) => ({ _id: id, toObject: () => ({ _id: id }) }));
let tenantQuery: any;
let distinctArgs: any[];
let updateArgs: any[] | undefined;
let foundTenant: any;

test.before(() => {
  (Tenant as any).find = (query: any) => {
    tenantQuery = query;
    const chain: any = { sort: () => chain, skip: () => chain, limit: async () => tenants };
    return chain;
  };
  (Tenant as any).countDocuments = async () => tenants.length;
  (Tenant as any).findById = () => ({ select: async () => foundTenant });
  (User as any).distinct = async (...args: any[]) => {
    distinctArgs = args;
    return ['t1'];
  };
  (User as any).aggregate = async (pipeline: any[]) =>
    pipeline[0].$match.twoFactorEnabled ? [{ _id: 't1', count: 2 }] : [{ _id: 't1', count: 5 }, { _id: 't2', count: 3 }];
  (User as any).updateMany = async (...args: any[]) => {
    updateArgs = args;
    return { modifiedCount: 2 };
  };
});
test.after(() => {
  Object.assign(Tenant, { find: original.find, countDocuments: original.countDocuments, findById: original.findById });
  Object.assign(User, { distinct: original.distinct, aggregate: original.aggregate, updateMany: original.updateMany });
});

const run = async (handler: any, req: any) => {
  const out: any = { status: 200 };
  const res: any = { status(c: number) { out.status = c; return res; }, json(b: any) { out.body = b; return res; } };
  await handler(req, res);
  return out;
};

test('the list reports how many staff accounts of each Mahallu have two-factor on', async () => {
  const out = await run(getAllTenants, { query: {} });
  assert.equal(tenantQuery._id, undefined);
  assert.deepEqual(out.body.data.map((t: any) => [t._id, t.userCount, t.twoFactorCount]), [['t1', 5, 2], ['t2', 3, 0]]);
});

test('twoFactor=enabled narrows the list to Mahallus with a two-factor staff account', async () => {
  await run(getAllTenants, { query: { twoFactor: 'enabled' } });
  assert.equal(distinctArgs[0], 'tenantId');
  assert.equal(distinctArgs[1].twoFactorEnabled, true);
  assert.deepEqual(distinctArgs[1].role, { $ne: 'member' });
  assert.deepEqual(tenantQuery._id, { $in: ['t1'] });
});

test('turning it off clears the switch on that Mahallu only', async () => {
  foundTenant = { _id: 't1' };
  updateArgs = undefined;
  const out = await run(disableTenantTwoFactor, { params: { id: 't1' } });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.data, { disabled: 2 });
  assert.deepEqual(updateArgs, [{ tenantId: 't1', twoFactorEnabled: true }, { $set: { twoFactorEnabled: false } }]);
});

test('an unknown Mahallu is a 404 and nothing is written', async () => {
  foundTenant = null;
  updateArgs = undefined;
  const out = await run(disableTenantTwoFactor, { params: { id: 'missing' } });
  assert.equal(out.status, 404);
  assert.equal(updateArgs, undefined);
});
});
