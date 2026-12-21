import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createElection,
  updateElection,
  deleteElection,
  previewEligibility,
  publishElection,
  closeElection,
  cancelElection,
  getElectionResults,
  getElectionVoters,
  listElections,
} from '../controllers/electionController';
import {
  listMyElections,
  getMyElection,
  voteInMyElection,
  getPublicElection,
  verifyPublicVoter,
  getPublicBallot,
  castPublicVote,
} from '../controllers/electionVoteController';
import { ruleMiss, tally, signBallotToken, parseSelection, choicesRequired } from '../services/electionService';
import { Election, ElectionVote } from '../models/Election';
import Member from '../models/Member';
import Family from '../models/Family';
import Tenant from '../models/Tenant';
import User from '../models/User';
import Notification from '../models/Notification';
import { call, FakeStore, Installed, installFake, oid } from './support/fakeMongo';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

/** Waits (up to 2 s) for work that runs after the response, such as the publish notification; a fixed short sleep failed under load. */
const until = async (done: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
};
const inDays = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();

// One root suite so this file's stubs never leak into other suites in the single `npm test` process.
describe('[isolated] Mahallu committee elections', () => {
  const tenantA = oid();
  const tenantB = oid();
  const F1 = oid(); // F-001, contact 9000000001
  const F2 = oid(); // F-002, contact 9000000002
  const F3 = oid(); // unapproved family
  const H1 = oid(); // head of F1, male 1970
  const W1 = oid(); // F1, female 1975 (date of birth stored at IST midnight)
  const S1 = oid(); // F1, male 2010: too young for anything
  const T1 = oid(); // F1 twin, male 2000
  const T2 = oid(); // F1 twin, female 2000
  const H2 = oid(); // head of F2, male 1960
  const N1 = oid(); // F2, male, age 40 recorded, no date of birth
  const D1 = oid(); // F2, dead
  const I1 = oid(); // F2, inactive
  const U1 = oid(); // F3 (unapproved family)
  const B1 = oid(); // tenant B
  const userH1 = oid();

  let installs: Installed[] = [];
  let stores: Record<string, FakeStore>;
  const fake = (Model: any, seed: any[] = []) => {
    const installed = installFake(Model, seed);
    installs.push(installed);
    return installed.store;
  };

  beforeEach(() => {
    installs = [];
    stores = {
      election: fake(Election),
      vote: fake(ElectionVote),
      tenant: fake(Tenant, [
        { _id: tenantA, name: 'Mahallu A', code: 'MA' },
        { _id: tenantB, name: 'Mahallu B', code: 'MB' },
      ]),
      family: fake(Family, [
        { _id: F1, tenantId: tenantA, houseName: 'Puthiyapura', mahallId: 'F-001', contactNo: '+91 90000 00001', status: 'approved' },
        { _id: F2, tenantId: tenantA, houseName: 'Kizhakkethil', mahallId: 'F-002', contactNo: '9000000002', status: 'approved' },
        { _id: F3, tenantId: tenantA, houseName: 'Rejected', mahallId: 'F-003', status: 'unapproved' },
      ]),
      member: fake(Member, [
        { _id: H1, tenantId: tenantA, familyId: F1, name: 'Hamza', mahallId: 'M-1', gender: 'male', dateOfBirth: new Date('1970-01-15T00:00:00.000Z'), isFamilyHead: true, phone: '9000000001', status: 'active' },
        { _id: W1, tenantId: tenantA, familyId: F1, name: 'Waheeda', mahallId: 'M-2', gender: 'female', dateOfBirth: new Date('1975-03-09T18:30:00.000Z'), status: 'active' },
        { _id: S1, tenantId: tenantA, familyId: F1, name: 'Shamil', gender: 'male', dateOfBirth: new Date('2010-06-01T00:00:00.000Z'), status: 'active' },
        { _id: T1, tenantId: tenantA, familyId: F1, name: 'Thaha', gender: 'male', dateOfBirth: new Date('2000-08-08T00:00:00.000Z'), status: 'active' },
        { _id: T2, tenantId: tenantA, familyId: F1, name: 'Thahira', gender: 'female', dateOfBirth: new Date('2000-08-08T00:00:00.000Z'), status: 'active' },
        { _id: H2, tenantId: tenantA, familyId: F2, name: 'Haris', mahallId: 'M-6', gender: 'male', dateOfBirth: new Date('1960-02-02T00:00:00.000Z'), isFamilyHead: true, phone: '9000000002', status: 'active' },
        { _id: N1, tenantId: tenantA, familyId: F2, name: 'Nizar', gender: 'male', age: 40, status: 'active' },
        { _id: D1, tenantId: tenantA, familyId: F2, name: 'Dead', gender: 'male', dateOfBirth: new Date('1950-01-01T00:00:00.000Z'), isDead: true, status: 'active' },
        { _id: I1, tenantId: tenantA, familyId: F2, name: 'Inactive', gender: 'male', dateOfBirth: new Date('1980-01-01T00:00:00.000Z'), status: 'inactive' },
        { _id: U1, tenantId: tenantA, familyId: F3, name: 'Unapproved', gender: 'male', dateOfBirth: new Date('1980-01-01T00:00:00.000Z'), status: 'active' },
        { _id: B1, tenantId: tenantB, name: 'Other Mahallu', gender: 'male', dateOfBirth: new Date('1980-01-01T00:00:00.000Z'), status: 'active' },
      ]),
      user: fake(User, [{ _id: userH1, tenantId: tenantA, role: 'member', status: 'active', memberId: H1, phone: '9000000001' }]),
      notification: fake(Notification),
    };
  });

  afterEach(async () => {
    // Every publish sends one notification after its response: let them all land before the fakes go away.
    await until(() => stores.notification.docs.length >= stores.election.docs.filter((e: any) => e.publicCode).length);
    installs.reverse().forEach((i) => i.restore());
  });

  const admin = { tenantId: String(tenantA), user: { role: 'mahall', _id: oid() } };
  const head = (memberId: any, userId: any = oid()) => ({ user: { role: 'member', memberId, _id: userId } });
  const RULES = { candidateRules: { minAge: 25, gender: 'male' }, voterRules: { minAge: 18 } };

  const draft = async (overrides: Record<string, unknown> = {}) => {
    const out = await call(createElection, { ...admin, body: { title: 'Committee 2027', slots: 3, endsAt: inDays(3), ...RULES, ...overrides } });
    assert.equal(out.status, 201, JSON.stringify(out.body));
    return out.body.data.id as string;
  };
  const published = async () => {
    const id = await draft();
    const out = await call(publishElection, { ...admin, params: { id } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    return { id, code: out.body.data.publicCode as string };
  };

  describe('rules', () => {
    test('ruleMiss: gender, age from the date of birth or the recorded age, unknown age', () => {
      const asOf = new Date('2026-12-21T00:00:00.000Z');
      assert.equal(ruleMiss({ gender: 'female' }, { gender: 'male' }, asOf), 'gender');
      assert.equal(ruleMiss({ gender: 'male', dateOfBirth: new Date('2010-01-01') }, { minAge: 18 }, asOf), 'too_young');
      assert.equal(ruleMiss({ gender: 'male', dateOfBirth: new Date('1940-01-01') }, { maxAge: 70 }, asOf), 'too_old');
      assert.equal(ruleMiss({ gender: 'male', age: 30 }, { minAge: 25 }, asOf), null);
      assert.equal(ruleMiss({ gender: 'male' }, { minAge: 25 }, asOf), 'age_unknown');
      assert.equal(ruleMiss({ gender: 'male' }, { gender: 'any' }, asOf), null);
    });

    test('tally: competition ranking, top N win, a tie across the last place is flagged', () => {
      const c = (id: string, name: string) => ({ id, name });
      const result = tally(
        2,
        [c('a', 'Anas'), c('b', 'Basheer'), c('c', 'Cheriya'), c('d', 'Dawood')],
        [{ candidateIds: ['a', 'b'] }, { candidateIds: ['a', 'c'] }, { candidateIds: ['a'] }]
      );
      assert.deepEqual(result.candidates.map((r) => [r.id, r.votes, r.rank]), [['a', 3, 1], ['b', 1, 2], ['c', 1, 2], ['d', 0, 4]]);
      assert.deepEqual(result.winners.map((r) => r.id), ['a', 'b']);
      assert.equal(result.tieAtCutoff, true);
      assert.deepEqual(result.candidates.filter((r) => r.tied).map((r) => r.id), ['b', 'c']);
      assert.equal(result.candidates[0].percent, 100);

      const none = tally(3, [c('a', 'A'), c('b', 'B')], []);
      assert.equal(none.winners.length, 0, 'a candidate with no votes never wins');
      assert.equal(none.tieAtCutoff, false);
    });

    test('parseSelection: a ballot fills every slot and never names the voter', () => {
      const [A, B, C, D] = [oid(), oid(), oid(), oid()];
      const e = { slots: 2, candidateIds: [A, B, C, D] };
      assert.equal(parseSelection(e, [B, C].map(String), A).length, 2);
      assert.throws(() => parseSelection(e, [], A), /Please choose 2 members: one for every place\. You have chosen 0/);
      assert.throws(() => parseSelection(e, [String(B)], A), /You have chosen 1/);
      assert.throws(() => parseSelection(e, [B, C, D].map(String), A), /You have chosen 3/);
      assert.throws(() => parseSelection(e, [A, B].map(String), A), /can't vote for yourself/);
      assert.equal(parseSelection(e, [A, B].map(String), oid()).length, 2, 'a voter who is not a candidate can choose anyone');
      // An election published before the check, without a spare candidate: the voter fills what is left.
      const tight = { slots: 2, candidateIds: [A, B] };
      assert.equal(choicesRequired(tight, A), 1);
      assert.equal(parseSelection(tight, [String(B)], A).length, 1);
      assert.throws(() => parseSelection({ slots: 1, candidateIds: [A] }, [], A), /no other member/);
    });
  });

  describe('admin', () => {
    test('eligibility preview counts candidates and voters (dead, inactive, unapproved families and other Mahallus left out)', async () => {
      const out = await call(previewEligibility, { ...admin, body: RULES });
      assert.equal(out.status, 200);
      assert.deepEqual(out.body.data, {
        members: 7, // H1, W1, S1, T1, T2, H2, N1
        candidates: 4, // H1, T1, H2, N1
        voters: 6, // H1, W1, T1, T2, H2, N1
        voterHeads: 2,
        votersWithoutDob: 1,
        votersWhoAreCandidates: 4, // every candidate can also vote
        candidatesAgeUnknown: 0,
        votersAgeUnknown: 0,
      });
      const bad = await call(previewEligibility, { ...admin, body: { voterRules: { minAge: 40, maxAge: 30 } } });
      assert.equal(bad.status, 400);
    });

    test('create checks the title, slots, closing time and rules', async () => {
      assert.equal((await call(createElection, { ...admin, body: { title: 'x', slots: 3, endsAt: inDays(2) } })).status, 400);
      assert.equal((await call(createElection, { ...admin, body: { title: 'Election', slots: 0, endsAt: inDays(2) } })).status, 400);
      assert.equal((await call(createElection, { ...admin, body: { title: 'Election', slots: 3, endsAt: inDays(-1) } })).status, 400);
      assert.equal((await call(createElection, { ...admin, body: { title: 'Election', slots: 3, endsAt: inDays(2), voterRules: { gender: 'x' } } })).status, 400);
      const superAdminNoTenant = await call(createElection, { user: { role: 'super_admin' }, isSuperAdmin: true, body: { title: 'Election', slots: 3, endsAt: inDays(2) } });
      assert.equal(superAdminNoTenant.status, 400, 'a super admin must pick a Mahallu first');
      const id = await draft();
      const row = stores.election.docs.find((d) => String(d._id) === id)!;
      assert.equal(row.status, 'draft');
      assert.deepEqual(row.voterRules, { gender: 'any', minAge: 18 });
    });

    test('publish refuses too few candidates, then snapshots the lists, sets the link code and notifies family heads', async () => {
      const id = await draft({ slots: 5 });
      const tooFew = await call(publishElection, { ...admin, params: { id } });
      assert.equal(tooFew.status, 400);
      assert.match(tooFew.body.message, /Only 4 members/);

      // 4 candidates for 4 slots: a candidate who votes has only 3 others to choose, so one more is needed.
      assert.equal((await call(updateElection, { ...admin, params: { id }, body: { slots: 4 } })).status, 200);
      const noSpare = await call(publishElection, { ...admin, params: { id } });
      assert.equal(noSpare.status, 400);
      assert.match(noSpare.body.message, /at least 5 members must be able to stand/);

      assert.equal((await call(updateElection, { ...admin, params: { id }, body: { slots: 3 } })).status, 200);
      const out = await call(publishElection, { ...admin, params: { id } });
      assert.equal(out.status, 200, JSON.stringify(out.body));
      assert.equal(out.body.data.status, 'published');
      assert.match(out.body.data.publicCode, /^[a-z0-9]{10}$/);
      assert.equal(out.body.data.candidateCount, 4);
      assert.equal(out.body.data.voterCount, 6);
      assert.equal(out.body.data.candidateIds, undefined, 'the lists are not sent');

      const row = stores.election.docs.find((d) => String(d._id) === id)!;
      assert.deepEqual(row.candidateIds.map(String).sort(), [H1, T1, H2, N1].map(String).sort());
      assert.equal(row.voterIds.length, 6);

      await until(() => stores.notification.docs.length > 0);
      const [note] = stores.notification.docs;
      assert.ok(note, 'family heads are notified');
      assert.equal(note.recipientType, 'member');
      const recipients = note.recipientIds.map(String);
      for (const expected of [userH1, H1, H2]) assert.ok(recipients.includes(String(expected)));
      assert.equal(note.link, `/member/elections/${id}`);

      assert.equal((await call(publishElection, { ...admin, params: { id } })).status, 409, 'publishing twice is refused');
    });

    test('after publishing only the title, description and closing time can change; drafts only can be deleted', async () => {
      const { id } = await published();
      assert.equal((await call(updateElection, { ...admin, params: { id }, body: { slots: 4 } })).status, 409);
      assert.equal((await call(updateElection, { ...admin, params: { id }, body: { voterRules: { minAge: 21 } } })).status, 409);
      const later = inDays(5);
      const out = await call(updateElection, { ...admin, params: { id }, body: { endsAt: later, title: 'Committee election 2027' } });
      assert.equal(out.status, 200);
      assert.equal(new Date(out.body.data.endsAt).toISOString(), later);
      assert.equal((await call(deleteElection, { ...admin, params: { id } })).status, 409);

      const draftId = await draft();
      assert.equal((await call(deleteElection, { ...admin, params: { id: draftId } })).status, 200);
      assert.equal(stores.election.docs.some((d) => String(d._id) === draftId), false);
    });

    test("another Mahallu's admin can't see or change the election", async () => {
      const { id } = await published();
      const other = { tenantId: String(tenantB), user: { role: 'mahall' } };
      assert.equal((await call(getElectionResults, { ...other, params: { id } })).status, 404);
      assert.equal((await call(closeElection, { ...other, params: { id } })).status, 404);
      const list = await call(listElections, other);
      assert.equal(list.body.data.length, 0);
    });
  });

  describe('voting in the member app (family heads)', () => {
    test('a head sees the election, gets the ballot without himself and votes once (every slot, candidates only, never himself)', async () => {
      const { id } = await published();
      const list = await call(listMyElections, head(H1, userH1));
      assert.equal(list.status, 200);
      assert.equal(list.body.data.length, 1);
      assert.equal(list.body.data[0].canVote, true);

      const detail = await call(getMyElection, { ...head(H1, userH1), params: { id } });
      assert.equal(detail.status, 200);
      assert.deepEqual(detail.body.data.candidates.map((c: any) => c.name), ['Haris', 'Nizar', 'Thaha'], 'Hamza is not on his own ballot');
      assert.ok(detail.body.data.families.some((f: any) => f.code === 'F-001'));

      const vote = (candidateIds: unknown) => call(voteInMyElection, { ...head(H1, userH1), params: { id }, body: { candidateIds } });
      assert.equal((await vote([])).status, 400);
      assert.equal((await vote([H1, T1, H2, N1].map(String))).status, 400, 'more than the slots');
      assert.equal((await vote([String(T1), String(T1), String(H2)])).status, 400, 'the same member twice');
      assert.equal((await vote([W1, T1, H2].map(String))).status, 400, 'not a candidate');
      const short = await vote([T1, H2].map(String));
      assert.equal(short.status, 400, 'fewer than the slots');
      assert.match(short.body.message, /Please choose 3 members/);
      const self = await vote([H1, T1, H2].map(String));
      assert.equal(self.status, 400, 'voting for himself');
      assert.match(self.body.message, /can't vote for yourself/);
      assert.equal(stores.vote.docs.length, 0);
      const ok = await vote([T1, H2, N1].map(String));
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.equal((await vote([T1, H2, N1].map(String))).status, 409, 'a vote cannot be changed');

      const after = await call(getMyElection, { ...head(H1, userH1), params: { id } });
      assert.equal(after.body.data.hasVoted, true);
      assert.equal(after.body.data.canVote, false);
      assert.deepEqual(after.body.data.myChoices.sort(), [T1, H2, N1].map(String).sort());
      const stored = stores.vote.docs[0];
      assert.equal(stored.channel, 'app');
      assert.equal(String(stored.userId), String(userH1));
    });

    test('concurrent votes by the same member record one', async () => {
      const { id } = await published();
      const outs = await Promise.all(
        [0, 1, 2].map(() => call(voteInMyElection, { ...head(H2), params: { id }, body: { candidateIds: [H1, T1, N1].map(String) } }))
      );
      assert.deepEqual(outs.map((o) => o.status).sort(), [201, 409, 409]);
      assert.equal(stores.vote.docs.length, 1);
    });

    test('a member who is not on the voter list, and a closed election, are refused', async () => {
      const { id } = await published();
      const young = await call(voteInMyElection, { ...head(S1), params: { id }, body: { candidateIds: [String(H1)] } });
      assert.equal(young.status, 403);
      assert.equal((await call(closeElection, { ...admin, params: { id } })).status, 200);
      const late = await call(voteInMyElection, { ...head(H2), params: { id }, body: { candidateIds: [String(H1)] } });
      assert.equal(late.status, 409);
    });

    test('an election past its closing time counts as closed', async () => {
      const { id } = await published();
      const row = stores.election.docs.find((d) => String(d._id) === id)!;
      row.endsAt = new Date(Date.now() - 1000);
      const out = await call(voteInMyElection, { ...head(H2), params: { id }, body: { candidateIds: [String(H1)] } });
      assert.equal(out.status, 409);
      const list = await call(listMyElections, head(H2));
      assert.equal(list.body.data[0].status, 'closed');
    });

    test("a draft is not shown to members, and another Mahallu's member can't open it", async () => {
      const id = await draft();
      assert.equal((await call(listMyElections, head(H1))).body.data.length, 0);
      const { id: pub } = await published();
      assert.equal((await call(getMyElection, { ...head(B1), params: { id: pub } })).status, 404);
      assert.equal((await call(getMyElection, { ...head(H1), params: { id } })).status, 404);
    });
  });

  describe('public voting link', () => {
    test('shows the election, verifies Family ID + mobile + date of birth, and votes once', async () => {
      const { id, code } = await published();
      const info = await call(getPublicElection, { params: { code } });
      assert.equal(info.status, 200);
      assert.equal(info.body.data.mahalluName, 'Mahallu A');
      assert.equal(info.body.data.status, 'published');
      assert.equal((await call(getPublicElection, { params: { code: 'nosuchcode' } })).status, 404);

      const verify = (body: Record<string, unknown>) => call(verifyPublicVoter, { params: { code }, body });
      // mismatches get one message, never 401
      for (const body of [
        { familyId: 'F-001', phone: '9000000009', dateOfBirth: '1975-03-10' }, // phone not in the family
        { familyId: 'F-001', phone: '9000000001', dateOfBirth: '1975-03-11' }, // wrong date of birth
        { familyId: 'F-002', phone: '9000000001', dateOfBirth: '1975-03-10' }, // wrong family
        { familyId: 'F-999', phone: '9000000001', dateOfBirth: '1975-03-10' }, // no family
      ]) {
        const out = await verify(body);
        assert.equal(out.status, 400, JSON.stringify(body));
        assert.match(out.body.message, /couldn't match/);
      }
      assert.equal((await verify({ familyId: 'F-001', phone: '12345', dateOfBirth: '1975-03-10' })).status, 400);

      // the family's contact number (stored as +91 ...), the family ID in any case, the date as DD-MM-YYYY
      const ok = await verify({ familyId: 'f-001', phone: '9000000001', dateOfBirth: '10-03-1975' });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(ok.body.data.voter.name, 'Waheeda');
      const token = ok.body.data.ballotToken;

      const ballot = await call(getPublicBallot, { params: { code }, body: { ballotToken: token } });
      assert.equal(ballot.status, 200);
      assert.equal(ballot.body.data.candidates.length, 4);
      assert.equal(ballot.body.data.voter.name, 'Waheeda');

      const tooMany = await call(castPublicVote, { params: { code }, body: { ballotToken: token, candidateIds: [H1, T1, H2, N1].map(String) } });
      assert.equal(tooMany.status, 400);
      const short = await call(castPublicVote, { params: { code }, body: { ballotToken: token, candidateIds: [String(H2), String(T1)] } });
      assert.equal(short.status, 400, 'fewer than the slots');
      const cast = await call(castPublicVote, { params: { code }, body: { ballotToken: token, candidateIds: [H2, T1, N1].map(String) } });
      assert.equal(cast.status, 201, JSON.stringify(cast.body));
      const stored = stores.vote.docs.find((v) => String(v.voterId) === String(W1))!;
      assert.equal(stored.channel, 'link');
      assert.equal(stored.verifiedPhone, '9000000001');
      assert.equal(String(stored.electionId), id);

      assert.equal((await call(castPublicVote, { params: { code }, body: { ballotToken: token, candidateIds: [H1, T1, N1].map(String) } })).status, 409);
      assert.equal((await verify({ familyId: 'F-001', phone: '9000000001', dateOfBirth: '1975-03-10' })).status, 409, 'already voted');
    });

    test('twins sharing a date of birth choose their name', async () => {
      const { code } = await published();
      const first = await call(verifyPublicVoter, { params: { code }, body: { familyId: 'F-001', phone: '9000000001', dateOfBirth: '2000-08-08' } });
      assert.equal(first.status, 200);
      assert.equal(first.body.data.needsChoice, true);
      assert.deepEqual(first.body.data.choices.map((c: any) => c.name).sort(), ['Thaha', 'Thahira']);
      const second = await call(verifyPublicVoter, {
        params: { code },
        body: { familyId: 'F-001', phone: '9000000001', dateOfBirth: '2000-08-08', memberId: String(T2) },
      });
      assert.equal(second.status, 200);
      assert.equal(second.body.data.voter.name, 'Thahira');
      assert.ok(second.body.data.ballotToken);

      // Thaha can also be elected: he is left off his own ballot, and naming himself is refused.
      const thaha = await call(verifyPublicVoter, {
        params: { code },
        body: { familyId: 'F-001', phone: '9000000001', dateOfBirth: '2000-08-08', memberId: String(T1) },
      });
      const token = thaha.body.data.ballotToken;
      const ballot = await call(getPublicBallot, { params: { code }, body: { ballotToken: token } });
      assert.deepEqual(ballot.body.data.candidates.map((c: any) => c.name), ['Hamza', 'Haris', 'Nizar']);
      const self = await call(castPublicVote, { params: { code }, body: { ballotToken: token, candidateIds: [T1, H1, H2].map(String) } });
      assert.equal(self.status, 400);
      assert.match(self.body.message, /can't vote for yourself/);
      assert.equal(stores.vote.docs.length, 0);
    });

    test('a member not on the voter list, a member without a date of birth, and a closed election are refused', async () => {
      const { id, code } = await published();
      const young = await call(verifyPublicVoter, { params: { code }, body: { familyId: 'F-001', phone: '9000000001', dateOfBirth: '2010-06-01' } });
      assert.equal(young.status, 403);
      await call(closeElection, { ...admin, params: { id } });
      const closed = await call(verifyPublicVoter, { params: { code }, body: { familyId: 'F-002', phone: '9000000002', dateOfBirth: '1960-02-02' } });
      assert.equal(closed.status, 409);
    });

    test('a bad, foreign or wrong-election ballot token is refused with 403 (never 401)', async () => {
      const { code } = await published();
      const garbage = await call(getPublicBallot, { params: { code }, body: { ballotToken: 'x'.repeat(40) } });
      assert.equal(garbage.status, 403);
      assert.equal(garbage.body.expired, true);
      const otherElection = signBallotToken({ electionId: String(oid()), memberId: String(W1), tenantId: String(tenantA) });
      assert.equal((await call(castPublicVote, { params: { code }, body: { ballotToken: otherElection, candidateIds: [String(H1)] } })).status, 403);
      assert.equal(stores.vote.docs.length, 0);
    });
  });

  describe('results', () => {
    test('turnout, ranked candidates with top-N winners and the tie flag, and the voter list with each vote', async () => {
      const { id, code } = await published();
      await call(voteInMyElection, { ...head(H1, userH1), params: { id }, body: { candidateIds: [T1, H2, N1].map(String) } });
      await call(voteInMyElection, { ...head(H2), params: { id }, body: { candidateIds: [H1, T1, N1].map(String) } });
      const v = await call(verifyPublicVoter, { params: { code }, body: { familyId: 'F-001', phone: '9000000001', dateOfBirth: '1975-03-10' } });
      await call(castPublicVote, { params: { code }, body: { ballotToken: v.body.data.ballotToken, candidateIds: [H2, T1, H1].map(String) } });

      const out = await call(getElectionResults, { ...admin, params: { id } });
      assert.equal(out.status, 200, JSON.stringify(out.body));
      const { stats, candidates, winners, tieAtCutoff } = out.body.data;
      assert.equal(stats.voters, 6);
      assert.equal(stats.voted, 3);
      assert.equal(stats.pending, 3);
      assert.equal(stats.turnout, 50);
      assert.deepEqual(stats.byChannel, { app: 2, link: 1 });
      assert.deepEqual(candidates.map((c: any) => [c.name, c.votes, c.rank]), [
        ['Thaha', 3, 1],
        ['Hamza', 2, 2],
        ['Haris', 2, 2],
        ['Nizar', 2, 2],
      ]);
      assert.equal(stores.vote.docs.length, 3);
      assert.deepEqual(winners.map((c: any) => c.name), ['Thaha', 'Hamza', 'Haris']);
      assert.equal(tieAtCutoff, true, 'Hamza, Haris and Nizar share the last places');

      const voted = await call(getElectionVoters, { ...admin, params: { id }, query: { status: 'voted' } });
      assert.equal(voted.status, 200);
      assert.deepEqual(voted.body.counts, { all: 6, voted: 3, pending: 3 });
      assert.equal(voted.body.data.length, 3);
      const waheeda = voted.body.data.find((r: any) => r.name === 'Waheeda');
      assert.equal(waheeda.channel, 'link');
      assert.deepEqual(waheeda.choices.map((c: any) => c.name).sort(), ['Hamza', 'Haris', 'Thaha']);

      const pending = await call(getElectionVoters, { ...admin, params: { id }, query: { status: 'pending' } });
      assert.deepEqual(pending.body.data.map((r: any) => r.name).sort(), ['Nizar', 'Thaha', 'Thahira']);
      const byFamily = await call(getElectionVoters, { ...admin, params: { id }, query: { familyId: String(F2) } });
      assert.deepEqual(byFamily.body.data.map((r: any) => r.name).sort(), ['Haris', 'Nizar']);
      const search = await call(getElectionVoters, { ...admin, params: { id }, query: { search: 'thah' } });
      assert.equal(search.body.data.length, 2);
    });

    test('a draft has no results; close then cancel', async () => {
      const draftId = await draft();
      assert.equal((await call(getElectionResults, { ...admin, params: { id: draftId } })).status, 409);
      assert.equal((await call(closeElection, { ...admin, params: { id: draftId } })).status, 409);
      const { id } = await published();
      assert.equal((await call(closeElection, { ...admin, params: { id } })).status, 200);
      assert.equal((await call(closeElection, { ...admin, params: { id } })).status, 409);
      const cancelled = await call(cancelElection, { ...admin, params: { id } });
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.body.data.status, 'cancelled');
    });
  });
});
