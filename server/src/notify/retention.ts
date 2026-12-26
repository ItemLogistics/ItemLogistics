// Retention of the notification queue (#65 step 6): sent deliveries after 7 days, failed and dropped ones after 30,
// notifications after 7 days once they are fanned out. A batch deletes at most 500 deliveries and 500 notifications,
// each delete one range of the DoneAt or CreatedAt index (db/notify-queue.ts cleanUpBatch), in its own BEGIN IMMEDIATE
// with a 50 ms wait (the sender tries for as long); one run does at most 20 batches, so it blocks the event loop only briefly, and says
// whether more is left for the next run. A run that goes on is logged once, with the totals, when the last one ends.
import { cleanUpBatch } from '../db/notify-queue.ts';
import { withImmediate } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import type { At } from '../db/place.ts';
import { isBusy, type Log } from '../signin/store.ts';
import { CLEANUP_BATCH, CLEANUP_BATCHES, KEEP_FAILED_MS, KEEP_NOTIFICATIONS_MS, KEEP_SENT_MS } from './rules.ts';

/** The totals of the runs that go on, and whether one more is due. */
export interface Cleaned {
    deleted: number;
    batches: number;
    more: boolean;
}

export const cleaned = (): Cleaned => ({ deleted: 0, batches: 0, more: false });

/** One run; the rows it deleted, or -1 when the database was busy (that ends the runs). */
export function cleanUpRun(at: At, now: number, log: Log, totals: Cleaned): number {
    const cuts = { sent: now - KEEP_SENT_MS, failed: now - KEEP_FAILED_MS, notifications: now - KEEP_NOTIFICATIONS_MS };
    let deleted = 0;
    totals.more = false;
    const db = openDb(at, { timeoutMs: 50 });
    try {
        for (let removed = -1, run = 0; removed !== 0; run++) {
            if (run === CLEANUP_BATCHES) {
                totals.more = true;
                break;
            }
            removed = withImmediate(db, () => cleanUpBatch(db, cuts, CLEANUP_BATCH), 0);
            deleted += removed;
            totals.batches += 1;
        }
    } catch (error) {
        if (!isBusy(error)) throw error;
        log('warn', 'notification clean-up stopped: the database is busy', { event: 'notify-cleaned', deleted: totals.deleted + deleted, batches: totals.batches });
        Object.assign(totals, cleaned());
        return -1;
    } finally {
        db.close();
    }
    totals.deleted += deleted;
    if (!totals.more) {
        if (totals.deleted > 0) log('info', 'notifications cleaned up', { event: 'notify-cleaned', deleted: totals.deleted, batches: totals.batches });
        Object.assign(totals, cleaned());
    }
    return deleted;
}
