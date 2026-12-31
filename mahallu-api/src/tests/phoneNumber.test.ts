import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import User from '../models/User';
import Member from '../models/Member';
import OTP from '../models/OTP';
import { sendOTP, signInMethod, verifyOTP } from '../controllers/otpController';
import { loginRateLimiter } from '../middleware/rateLimit';
import { createUserValidation } from '../validations/userValidation';
import {
  PHONE_COUNTRIES, internationalDigits, isStoredPhone, joinPhone, normalizePhone, phoneMessage, splitPhone,
} from '../shared/phoneNumber';
import { canonicalPhone, deliveryPhone, getPhoneVariants, samePhone } from '../utils/phone';
import { call, installFake, oid } from './support/fakeMongo';

/** Phone numbers of any country: an Indian one stays ten bare digits, any other is "+", calling code, number. */
describe('phone numbers', () => {
  test('an Indian number becomes its ten digits, however it is written', () => {
    for (const text of ['9876543210', '98765 43210', '+91 98765-43210', '919876543210', '09876543210', '0091 9876543210', '+91 (0) 98765 43210', '\u202a+91 98765 43210\u202c']) {
      assert.equal(normalizePhone(text), '9876543210', text);
    }
  });

  test('a number of another country keeps its + and calling code, and loses the 0 dialled only inside the country', () => {
    assert.equal(normalizePhone('+971 50 123 4567'), '+971501234567');
    assert.equal(normalizePhone('00971501234567'), '+971501234567');
    assert.equal(normalizePhone('+971 (0)50 123 4567'), '+971501234567');
    assert.equal(normalizePhone('+44 7911 123456'), '+447911123456');
    assert.equal(normalizePhone('+1 (213) 373-4253'), '+12133734253');
    assert.equal(normalizePhone('+39 06 6982'), '+39066982', 'in Italy the 0 is part of the number');
  });

  test('the wrong number of digits for the country, an unknown code and plain text are refused', () => {
    for (const text of ['', undefined, null, '98765', '98765432101', '+919876', '+97150123456789', '+971501', '+999123456789', 'call me', '+', 'ahmed9876543210']) {
      assert.equal(normalizePhone(text), undefined, String(text));
    }
  });

  test('only the stored form counts as stored', () => {
    assert.ok(isStoredPhone('9876543210'));
    assert.ok(isStoredPhone('+971501234567'));
    for (const text of ['+919876543210', '98765 43210', '971501234567', '']) assert.equal(isStoredPhone(text), false, text);
    assert.equal(phoneMessage('98765'), 'Please enter a 10-digit phone number.');
    assert.equal(phoneMessage('+97150', 'contact number'), 'Please enter a valid contact number for the selected country.');
  });

  test('a form splits a number into country and digits, and puts it back together as it is typed', () => {
    assert.deepEqual(splitPhone('9876543210'), { iso: 'IN', national: '9876543210' });
    assert.deepEqual(splitPhone('+919876543210'), { iso: 'IN', national: '9876543210' });
    assert.deepEqual(splitPhone('+971501234567'), { iso: 'AE', national: '501234567' });
    assert.deepEqual(splitPhone('', 'QA'), { iso: 'QA', national: '' });
    assert.equal(splitPhone('+12133734253').iso, 'US');
    assert.equal(splitPhone('+12133734253', 'CA').iso, 'CA', 'the chosen country wins among those sharing a code');
    assert.equal(joinPhone('AE', '050 123'), '+97150123');
    assert.equal(joinPhone('AE', ''), '');
    assert.equal(joinPhone('IN', '98765432109'), '9876543210');
    for (const { iso, dial, lengths } of PHONE_COUNTRIES) {
      const stored = joinPhone(iso, '7'.repeat(lengths[0]));
      assert.equal(normalizePhone(stored), stored, iso);
      assert.equal(splitPhone(stored, iso).iso, iso, `${iso} +${dial}`);
    }
  });

  test('links and WhatsApp get the calling code', () => {
    assert.equal(internationalDigits('9876543210'), '919876543210');
    assert.equal(internationalDigits('+6591234567'), '6591234567');
    assert.equal(deliveryPhone('98765 43210'), '919876543210');
    assert.equal(deliveryPhone('+6591234567'), '+6591234567');
    assert.equal(deliveryPhone('123'), undefined);
  });

  test('SECURITY: numbers of two countries that end alike, or read alike without the +, are not the same phone', () => {
    assert.equal(samePhone('+19876543210', '9876543210'), false);
    assert.equal(samePhone('+6591234567', '6591234567'), false, 'Singapore against India');
    assert.equal(samePhone('+99 9876543210', '9876543210'), false, 'an unreadable foreign number matches nothing');
    assert.equal(canonicalPhone('+99 9876543210'), '');
    assert.ok(samePhone('+971 50 123 4567', '+971501234567'));
    assert.deepEqual(getPhoneVariants('+6591234567'), ['+6591234567']);
    assert.deepEqual(getPhoneVariants('9876543210').sort(), ['+919876543210', '919876543210', '9876543210']);
  });

  test('SECURITY: spacing a phone number differently in the username field buys no extra sign-in tries', () => {
    const hit = (username: string) => {
      let status = 200;
      const res: any = { status: (code: number) => { status = code; return res; }, json: () => res };
      loginRateLimiter({ ip: '203.0.113.77', body: { username } } as any, res, () => undefined);
      return status;
    };
    for (let i = 0; i < 10; i += 1) assert.equal(hit(`+971 50 ${' '.repeat(i)}1234567`), 200);
    assert.equal(hit('+971501234567'), 429);
  });

  test('a user can be created with a number of another country, and not with a half-typed one', async () => {
    const problems = async (phone: string) => {
      const req: any = { body: { name: 'Admin', phone } };
      const found: string[] = [];
      for (const rule of createUserValidation) found.push(...(await rule.run(req)).array().filter((e: any) => e.path === 'phone').map((e) => e.msg));
      return found;
    };
    assert.deepEqual(await problems('+971501234567'), []);
    assert.deepEqual(await problems('9876543210'), []);
    assert.deepEqual(await problems('+97150'), ['Please enter a valid phone number for the selected country.']);
    assert.deepEqual(await problems('98765'), ['Please enter a 10-digit phone number.']);
  });

  test('an OTP signs in the account with that foreign number, and not the Indian one that reads alike', async () => {
    const saved = { env: process.env.NODE_ENV, secret: process.env.JWT_SECRET, echo: process.env.OTP_DEV_ECHO };
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'phone-number-test-secret';
    process.env.OTP_DEV_ECHO = 'true'; // the reply carries the code, and no WhatsApp message is sent
    const abroad = oid();
    const user = (over: Record<string, unknown>) => ({ role: 'super_admin', isSuperAdmin: true, status: 'active', tokenVersion: 0, ...over });
    const fakes = [
      installFake(User, [
        user({ _id: oid(), name: 'India', phone: '6591234567' }),
        user({ _id: abroad, name: 'Singapore', phone: '+6591234567' }),
      ]),
      installFake(Member, []),
      installFake(OTP, []),
    ];
    try {
      const sent = await call(sendOTP, { body: { phone: '+65 9123 4567' } });
      assert.equal(sent.status, 200, JSON.stringify(sent.body));
      assert.equal(fakes[2].store.docs[0].phone, '+6591234567');
      const reply = await call(verifyOTP, { body: { phone: '+6591234567', otp: sent.body.otp } });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.equal(String(reply.body.data.user._id ?? reply.body.data.user.id), String(abroad));
    } finally {
      fakes.forEach((f) => f.restore());
      for (const [key, value] of [['NODE_ENV', saved.env], ['JWT_SECRET', saved.secret], ['OTP_DEV_ECHO', saved.echo]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('the first sign-in step finds a Super Admin by a foreign number, and only that one', async () => {
    const users = installFake(User, [{ _id: oid(), phone: '+6591234567', role: 'super_admin', isSuperAdmin: true, status: 'active' }]);
    const method = async (phone: string) => (await call(signInMethod, { body: { phone } })).body.data.method;
    try {
      assert.equal(await method('+65 9123 4567'), 'otp');
      assert.equal(await method('6591234567'), 'password', 'the Indian number that reads alike');
    } finally {
      users.restore();
    }
  });

  test('the CMS copy is identical to the API copy', () => {
    const api = path.join(__dirname, '..', 'shared', 'phoneNumber.ts');
    const cms = path.join(__dirname, '..', '..', '..', 'mahallu-cms', 'src', 'utils', 'phoneNumber.ts');
    if (!fs.existsSync(cms)) return; // the API deployed on its own has no CMS beside it
    assert.equal(
      fs.readFileSync(cms, 'utf8'),
      fs.readFileSync(api, 'utf8'),
      'mahallu-cms/src/utils/phoneNumber.ts differs from mahallu-api/src/shared/phoneNumber.ts: copy the edited one over the other'
    );
  });
});
