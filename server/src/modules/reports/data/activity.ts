// Reports > Activity Log (#65 step 9): the newest 500 entries, or, with a first or a last day, every entry of those
// days in the site's time zone.
import type { Db } from '../../../db/sqlite.ts';
import { activityLog, type LogEntry } from '../../../activity/log.ts';
import { isHosted } from '../../../activity/recent.ts';
import { dayRange } from '../../../lib/zone.ts';
import type { Days } from '../query.ts';

/** How many of the newest entries the tab shows without a day; the print names the number. */
export const ACTIVITY_LIMIT = 500;

export interface ActivityOptions {
    readonly zone: string;
    readonly hosted?: boolean;
    /** The request's signal: a request given up stops the read */
    readonly signal?: AbortSignal;
}

export function activityReport(db: Db, { from, to }: Days, { zone, hosted = isHosted(), signal }: ActivityOptions): Promise<LogEntry[]> {
    const all = from === null && to === null;
    return activityLog(db, {
        range: all ? null : dayRange(zone, from, to), limit: all ? ACTIVITY_LIMIT : null, hosted, ...(signal === undefined ? {} : { signal }),
    });
}
