import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  ActivityLog,
  DEFAULT_ACTIVITY_LOG_RETENTION_DAYS,
  activityLogExpiry,
  activityLogRetentionDays,
} from '../models/Social';
import { deleteOldActivityLogs } from '../services/activityLogCleanup';
import { SECURITY_ACTIONS, recordSecurityEvent } from '../utils/securityAudit';

/**
 * Activity-log retention: new entries get an `expiresAt` (default now + 7 days, override with
 * ACTIVITY_LOG_RETENTION_DAYS) with its own TTL index. The existing createdAt index is left alone (a
 * TTL option on an existing non-TTL index would raise IndexOptionsConflict at startup). Entries already
 * stored with no expiry, or a longer one, are deleted by the daily cleanup; security audit rows are kept longer.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-03-01T10:00:00.000Z');

test('the default retention is 7 days', () => {
  assert.equal(DEFAULT_ACTIVITY_LOG_RETENTION_DAYS, 7);
  assert.equal(activityLogRetentionDays({}), 7);
  assert.equal(activityLogExpiry(NOW, {}).getTime(), NOW.getTime() + 7 * DAY);
});

test('ACTIVITY_LOG_RETENTION_DAYS overrides it', () => {
  assert.equal(activityLogRetentionDays({ ACTIVITY_LOG_RETENTION_DAYS: '30' }), 30);
  assert.equal(activityLogExpiry(NOW, { ACTIVITY_LOG_RETENTION_DAYS: '30' }).getTime(), NOW.getTime() + 30 * DAY);
  assert.equal(activityLogExpiry(NOW, { ACTIVITY_LOG_RETENTION_DAYS: '365' }).getTime(), NOW.getTime() + 365 * DAY);
  assert.equal(activityLogRetentionDays({ ACTIVITY_LOG_RETENTION_DAYS: '90.9' }), 90);
});

test('a missing, empty, zero, negative or non-numeric value falls back to 7 (never "expire immediately")', () => {
  for (const value of ['', '0', '-5', 'abc', 'NaN', 'Infinity', ' ']) {
    assert.equal(activityLogRetentionDays({ ACTIVITY_LOG_RETENTION_DAYS: value }), 7, JSON.stringify(value));
  }
});

test('the expiry never lands before the entry was written', () => {
  const expires = activityLogExpiry(NOW, { ACTIVITY_LOG_RETENTION_DAYS: '1' });
  assert.ok(expires.getTime() > NOW.getTime());
});

test('a new entry gets expiresAt by default', () => {
  const before = Date.now();
  const entry: any = new ActivityLog({ action: 'create', entityType: 'x', httpMethod: 'POST', endpoint: '/x' });
  assert.ok(entry.expiresAt instanceof Date);
  assert.ok(entry.expiresAt.getTime() >= before + activityLogRetentionDays() * DAY - 1000);
});

test('the TTL lives on its own index; createdAt keeps its plain indexes', () => {
  const indexes = ActivityLog.schema.indexes();
  const ttl = indexes.filter(([, options]) => (options as any)?.expireAfterSeconds !== undefined);
  assert.equal(ttl.length, 1);
  assert.deepEqual(ttl[0][0], { expiresAt: 1 });
  assert.equal((ttl[0][1] as any).expireAfterSeconds, 0);
  // nothing else became a TTL index, in particular nothing on createdAt
  const onCreatedAt = indexes.filter(([keys]) => 'createdAt' in (keys as object));
  assert.ok(onCreatedAt.length >= 1);
  assert.ok(onCreatedAt.every(([, options]) => (options as any)?.expireAfterSeconds === undefined));
});

test('an entry written before the field existed is not given an expiry when it is read back', () => {
  // The TTL index only ever sees what is stored: a stored entry without expiresAt is never deleted.
  // Reading one back must not queue a write of the default either.
  const legacy: any = ActivityLog.hydrate({ _id: new mongoose.Types.ObjectId(), action: 'create', entityType: 'x', httpMethod: 'POST', endpoint: '/x' });
  assert.equal(legacy.isModified('expiresAt'), false);
  assert.ok(!(ActivityLog.schema.path('expiresAt') as any).isRequired);
});

test('the cleanup deletes by age, whatever expiry is stored, and never touches security rows', async (t) => {
  const deleteMany = t.mock.method(ActivityLog, 'deleteMany', async () => ({ acknowledged: true, deletedCount: 3 }) as any);
  assert.equal(await deleteOldActivityLogs(NOW), 3);
  assert.deepEqual(deleteMany.mock.calls[0].arguments[0], {
    createdAt: { $lt: new Date(NOW.getTime() - activityLogRetentionDays() * DAY) },
    action: { $nin: [...SECURITY_ACTIONS] },
  });
});

test('a security audit row is kept for 180 days', async (t) => {
  const create = t.mock.method(ActivityLog, 'create', async () => ({}) as any);
  const before = Date.now();
  await recordSecurityEvent({ method: 'POST', originalUrl: '/x' } as any, { action: 'reset user password', target: { id: null } });
  const { expiresAt } = create.mock.calls[0].arguments[0] as any;
  assert.ok(expiresAt.getTime() >= before + 180 * DAY);
});
