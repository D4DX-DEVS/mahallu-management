import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tooFewCandidates } from '../src/features/elections/electionUtils.ts';

// Every ballot fills all the slots and nobody votes for themselves; the API refuses to publish otherwise.
test('tooFewCandidates: slots need that many candidates, one more when voters can also stand', () => {
  assert.match(tooFewCandidates(5, { candidates: 4, votersWhoAreCandidates: 4 })!, /Only 4 members can be elected, but there are 5 slots/);
  assert.match(tooFewCandidates(4, { candidates: 4, votersWhoAreCandidates: 4 })!, /at least 5 members must be able to stand; only 4 can/);
  assert.equal(tooFewCandidates(4, { candidates: 4, votersWhoAreCandidates: 0 }), null, 'no voter is a candidate');
  assert.equal(tooFewCandidates(3, { candidates: 4, votersWhoAreCandidates: 4 }), null);
  assert.equal(tooFewCandidates(0, { candidates: 0, votersWhoAreCandidates: 0 }), null, 'slots not entered yet');
  assert.equal(tooFewCandidates(Number.NaN, { candidates: 0, votersWhoAreCandidates: 0 }), null);
});
