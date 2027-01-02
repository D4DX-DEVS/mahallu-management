import { ActivityLog, activityLogRetentionDays } from '../models/Social';
import { SECURITY_ACTIONS } from '../utils/securityAudit';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Permanently deletes activity-log entries older than ACTIVITY_LOG_RETENTION_DAYS. New entries expire on
 * their own (TTL on `expiresAt`); this covers the ones already stored with no expiry, or with a longer one
 * from an earlier setting. Security audit rows are skipped: they keep their own, longer expiry.
 */
export const deleteOldActivityLogs = async (now: Date = new Date()): Promise<number> => {
  const days = activityLogRetentionDays();
  const { deletedCount } = await ActivityLog.deleteMany({
    createdAt: { $lt: new Date(now.getTime() - days * DAY_MS) },
    action: { $nin: [...SECURITY_ACTIONS] },
  });
  if (deletedCount > 0) {
    console.info(`[ActivityLog] deleted ${deletedCount} entries older than ${days} day(s)`);
  }
  return deletedCount;
};

export const startActivityLogCleanup = (): (() => void) => {
  const run = () => {
    deleteOldActivityLogs().catch((err) => console.error('[ActivityLog] cleanup failed:', err?.message || err));
  };
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
};
