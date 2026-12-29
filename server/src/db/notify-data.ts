// What the migrator does to the queue of notifications (Notifications and NotificationDeliveries, #65 step 6)
// when data comes back that another run of the app may already have sent from: open deliveries are dropped, never sent
// a second time (at most once), and the marks (of the fan-out and of the mails, #13) move past every notification there
// is, so none is fanned out or mailed again; the days of the last mail summary and of the last message about
// software and licences (#459) are forgotten, so the next ones come at the next 07:00 and not at once. What that message told
// stays as it came back: what became due since is told then, and something told after the backup can be told a second time.
//
// Two callers, each inside the transaction that brings the data back:
//   - restore: migrate --for-restore, with the sign-ins of the copy (migrator.ts). The backup's open rows were most
//     likely sent by the live data after the backup was made.
//   - rollback: the carry file of a data rollback (sessions-carry-file.ts), in the transaction that applies it, so a kill
//     before the file is removed cannot leave the carried sign-ins in and the open rows waiting.
// A done delivery (sent, failed, dropped) stays as it is. A mail's rendered body is not kept once its row is done.
import { int, run, scalar, type Db } from './db.ts';

/** The NodeState key of the highest Notifications.Id fanned out into deliveries (0 in a new database). */
export const EXPANDED_TO = 'notify.expanded-to';
/** The NodeState key of the highest Notifications.Id planned for mail (#13); no row until the first plan. */
export const MAIL_PLANNED_TO = 'mail.planned-to';
/** The NodeState key of the mode and date of the last summary handled ("daily 2026-12-22"), or "off" (#13). */
export const MAIL_SUMMARY_DAY = 'mail.summary-day';

/** The NodeState keys of the messages about software and licences (#459, notify/due-plan.ts): the last slot handled, and what was told. */
export const SOFTWARE_DAY = 'software.day';
export const SOFTWARE_TOLD = 'software.told';

export type DropReason = 'restore' | 'rollback';

export interface Dropped {
    readonly reason: DropReason;
    /** Deliveries that were pending or sending. */
    readonly deliveries: number;
    /** Notifications above the mark (not fanned out yet) that the mark now passes. */
    readonly notifications: number;
}

/** The mark as a number; a missing or unreadable one counts as 0 (nothing fanned out). */
function markOf(db: Db): number {
    const value = Number(scalar(db, 'SELECT Value FROM NodeState WHERE Key = ?', EXPANDED_TO));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Drops every open delivery with the reason and moves the marks to the highest notification id, in the caller's transaction. */
export function dropOpen(db: Db, reason: DropReason, now = Date.now()): Dropped {
    const notifications = Number(scalar(db, 'SELECT count(*) FROM Notifications WHERE Id > ?', int(markOf(db))));
    const deliveries = run(db, `UPDATE NotificationDeliveries
        SET State = 'dropped', LastResult = ?, DoneAt = ?, ClaimToken = NULL, LeaseUntil = NULL,
            Body = CASE WHEN Channel = 'mail' THEN NULL ELSE Body END
        WHERE State IN ('pending', 'sending')`, reason, int(now));
    for (const mark of [EXPANDED_TO, MAIL_PLANNED_TO]) {
        run(db, `INSERT INTO NodeState (Key, Value) VALUES (?, (SELECT CAST(coalesce(max(Id), 0) AS TEXT) FROM Notifications))
            ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`, mark);
    }
    run(db, 'DELETE FROM NodeState WHERE Key IN (?, ?)', MAIL_SUMMARY_DAY, SOFTWARE_DAY);
    return { reason, deliveries, notifications };
}

/** The log line of a drop: a warning when it dropped anything. */
export function logDropped(
    log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number>) => void,
    { reason, deliveries, notifications }: Dropped,
): void {
    log(deliveries + notifications > 0 ? 'warn' : 'info', 'notify-dropped', { reason, deliveries, notifications });
}
