/**
 * The first step of sign-in: only an active Super Admin's number continues with an OTP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import User from '../models/User';
import { signInMethod } from '../controllers/otpController';
import { signInMethodRateLimiter } from '../middleware/rateLimit';
import { call, installFake, oid } from './support/fakeMongo';

const account = (phone: string, extra: Record<string, unknown> = {}) => ({
  _id: oid(), name: 'A', phone, role: 'mahall', isSuperAdmin: false, status: 'active', ...extra,
});
const superAdmin = { role: 'super_admin', isSuperAdmin: true };

const ask = async (users: any[], phone: string) => {
  const fake = installFake(User, users);
  try {
    const reply = await call(signInMethod, { body: { phone } });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body.data;
  } finally {
    fake.restore();
  }
};

test('SIGN-IN METHOD: a Super Admin continues with an OTP, however the number is stored', async () => {
  assert.deepEqual(await ask([account('9000000021', superAdmin)], '9000000021'), { method: 'otp' });
  assert.deepEqual(await ask([account('+919000000021', superAdmin)], '9000000021'), { method: 'otp' });
});

test('SIGN-IN METHOD: a number holding a Super Admin and another account continues with an OTP', async () => {
  const users = [account('9000000021'), account('9000000021', superAdmin)];
  assert.deepEqual(await ask(users, '9000000021'), { method: 'otp' });
});

test('SIGN-IN METHOD: everyone else gets the password step, and an unknown number looks the same', async () => {
  const users = [
    account('9000000022'),
    account('9000000023', { role: 'member' }),
    account('9000000024', { ...superAdmin, status: 'inactive' }),
  ];
  for (const phone of ['9000000022', '9000000023', '9000000024', '9000000099']) {
    assert.deepEqual(await ask(users, phone), { method: 'password' }, phone);
  }
});

test('SIGN-IN METHOD: the App Store review number uses its OTP without holding a Super Admin account', async () => {
  assert.deepEqual(await ask([account('8877665544')], '8877665544'), { method: 'otp' });
});

test('SIGN-IN METHOD: walking through numbers from one address is stopped', () => {
  const hit = (phone: string) => {
    let status = 200;
    const res: any = { status: (code: number) => { status = code; return res; }, json: () => res };
    signInMethodRateLimiter({ ip: '10.9.8.7', body: { phone } } as any, res, () => undefined);
    return status;
  };
  for (let i = 0; i < 30; i += 1) assert.equal(hit(`90000001${String(i).padStart(2, '0')}`), 200);
  assert.equal(hit('9000000199'), 429);
});
