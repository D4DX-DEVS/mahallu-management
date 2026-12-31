import Committee from '../models/Committee';
import Member from '../models/Member';
import Notification from '../models/Notification';
import { startOfIstDay } from '../utils/bannerWindow';

/** Committees are flagged this many days before their term ends (spec 29). */
export const TERM_WARNING_DAYS = 60;

export const termWarningCutoff = (from: Date = new Date()): Date =>
  new Date(from.getTime() + TERM_WARNING_DAYS * 24 * 60 * 60 * 1000);

/**
 * One notification per committee per term-end date. Re-running the sweep is
 * safe: the existing-notification check keeps it idempotent across restarts.
 */
export const runCommitteeTermExpiryCheck = async (): Promise<number> => {
  const expiring = await Committee.find({
    status: 'active',
    termEndDate: { $ne: null, $lte: termWarningCutoff(), $gte: new Date() },
  }).select('tenantId name termEndDate');

  let created = 0;

  for (const committee of expiring) {
    const endsOn = committee.termEndDate as Date;
    const link = `/committees/${committee._id}`;
    const title = 'Committee term ending';
    const message = `${committee.name} term ends on ${endsOn.toISOString().slice(0, 10)}. Schedule the re-election or extend the term.`;

    const already = await Notification.findOne({
      tenantId: committee.tenantId,
      link,
      title,
      message,
    }).select('_id');

    if (already) continue;

    await Notification.create({
      tenantId: committee.tenantId,
      recipientType: 'user',
      title,
      message,
      type: 'warning',
      link,
    });
    created += 1;
  }

  if (created > 0) {
    console.info(`[CommitteeTerm] created ${created} term-expiry notification(s)`);
  }
  return created;
};

type BearerLike = { member?: any; memberName?: string; role: string };

/** Office bearers with each member's name as it is today, so a past term still reads right later. */
export const withCurrentNames = async (bearers: BearerLike[], tenantId: any) => {
  const ids = bearers.map((b) => b.member).filter(Boolean);
  const names = new Map(
    (ids.length ? await Member.find({ _id: { $in: ids }, tenantId }).select('name') : []).map(
      (m: any) => [String(m._id), m.name as string]
    )
  );
  return bearers.map((b) => ({
    member: b.member,
    memberName: (b.member && names.get(String(b.member))) || b.memberName,
    role: b.role,
  }));
};

/**
 * A Mahallu committee whose term has ended (the IST day of its end date is over) becomes a previous term:
 * it is kept under Previous committees with its office bearers and meetings, and the Mahallu has no current
 * committee until the admin saves the new one. With `tenantId` only that Mahallu is checked (the committee
 * page does this on load); without it every Mahallu is (the daily job). Returns how many moved.
 */
export const archiveEndedMahalluCommittees = async (tenantId?: any, now: Date = new Date()): Promise<number> => {
  const ended = { kind: 'mahallu', termEndDate: { $ne: null, $lt: startOfIstDay(now) } };
  const committees = await Committee.find({ ...(tenantId ? { tenantId } : {}), ...ended }).select('tenantId officeBearers');

  let moved = 0;
  for (const committee of committees) {
    const officeBearers = await withCurrentNames(committee.officeBearers, committee.tenantId);
    // Only while it is still current and still ended: a term extended meanwhile stays current.
    const result = await Committee.updateOne(
      { _id: committee._id, ...ended },
      { $set: { kind: 'mahallu_past', status: 'inactive', officeBearers } }
    );
    moved += result.modifiedCount;
  }
  if (moved > 0 && !tenantId) {
    console.info(`[CommitteeTerm] moved ${moved} ended Mahallu committee(s) to previous committees`);
  }
  return moved;
};

export const startCommitteeTermScheduler = (): (() => void) => {
  // ponytail: setInterval like the varisangya reminder; idempotent check replaces a cron dep
  const DAY_MS = 24 * 60 * 60 * 1000;
  const run = () => {
    archiveEndedMahalluCommittees().catch((err) =>
      console.error('[CommitteeTerm] moving ended committees failed:', err?.message || err)
    );
    runCommitteeTermExpiryCheck().catch((err) =>
      console.error('[CommitteeTerm] check failed:', err?.message || err)
    );
  };
  run();
  const timer = setInterval(run, DAY_MS);
  // Never keep the process alive on its own, and hand back a stop function for graceful shutdown.
  timer.unref?.();
  console.info(`[CommitteeTerm] expiry scheduler started (${TERM_WARNING_DAYS}-day window)`);
  return () => clearInterval(timer);
};
