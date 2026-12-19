// What the migrator does to the queue of notifications (Notifications and NotificationDeliveries, m0004, #65 step 6)
// when data comes back that another run of the app may already have sent from: open deliveries are dropped, never sent
// a second time (at most once), and the mark moves past every notification there is, so none is fanned out again.
//
// Three callers, each inside the transaction that brings the data back or finds that it came back:
//   - restore: migrate --for-restore, with the sign-ins of the copy (migrator.ts). The backup's open rows were most
//     likely sent by the live data after the backup was made.
//   - rollback: the carry file of a data rollback (sessions-carry-file.ts), in the transaction that applies it, so a kill
//     before the file is removed cannot leave the carried sign-ins in and the open rows waiting.
//   - older-release: a release before the sign-ins ran on the data (signin-data.ts olderReleaseRan); it sent its own
//     messages, and may have restored a backup without this hook.
// A done delivery (sent, failed, dropped) stays as it is. A mail's rendered body is not kept once its row is done.
import type { RowChanges } from './migrations/types.ts';
import { int, run, scalar, type Db } from './sqlite.ts';

/** The NodeState key of the highest Notifications.Id fanned out into deliveries (seeded 0 by m0004). */
export const EXPANDED_TO = 'notify.expanded-to';

export type DropReason = 'restore' | 'rollback' | 'older-release';

export interface Dropped {
    readonly reason: DropReason;
    /** Deliveries that were pending or sending. */
    readonly deliveries: number;
    /** Notifications above the mark (not fanned out yet) that the mark now passes. */
    readonly notifications: number;
    /** The change in rows per table: NodeState +1 when the mark was missing. */
    readonly rows: RowChanges;
}

const hasTable = (db: Db, name: string): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?", name) === 1;

/** The mark as a number; a missing or unreadable one counts as 0 (nothing fanned out). */
function markOf(db: Db): number {
    const value = Number(scalar(db, 'SELECT Value FROM NodeState WHERE Key = ?', EXPANDED_TO));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * Drops every open delivery with the reason and moves the mark to the highest notification id, in the caller's
 * transaction. Null, changing nothing, when the database has not got the tables (m0004 not applied).
 */
export function dropOpen(db: Db, reason: DropReason, now = Date.now()): Dropped | null {
    if (!['Notifications', 'NotificationDeliveries', 'NodeState'].every((t) => hasTable(db, t))) return null;
    const marked = scalar(db, 'SELECT count(*) FROM NodeState WHERE Key = ?', EXPANDED_TO) === 1;
    const notifications = Number(scalar(db, 'SELECT count(*) FROM Notifications WHERE Id > ?', int(markOf(db))));
    const deliveries = run(db, `UPDATE NotificationDeliveries
        SET State = 'dropped', LastResult = ?, DoneAt = ?, ClaimToken = NULL, LeaseUntil = NULL,
            Body = CASE WHEN Channel = 'mail' THEN NULL ELSE Body END
        WHERE State IN ('pending', 'sending')`, reason, int(now));
    run(db, `INSERT INTO NodeState (Key, Value) VALUES (?, (SELECT CAST(coalesce(max(Id), 0) AS TEXT) FROM Notifications))
        ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`, EXPANDED_TO);
    return { reason, deliveries, notifications, rows: new Map([['NodeState', marked ? 0 : 1]]) };
}

/** The log line of a drop: a warning when it dropped anything; nothing when there was no queue. */
export function logDropped(
    log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number>) => void,
    dropped: Dropped | null,
): void {
    if (!dropped) return;
    const { reason, deliveries, notifications } = dropped;
    log(deliveries + notifications > 0 ? 'warn' : 'info', 'notify-dropped', { reason, deliveries, notifications });
}
