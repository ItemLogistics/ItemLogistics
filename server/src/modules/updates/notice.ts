// How the last update from the browser ended (#103), for a line on the overview: only for an admin who may install one, and for
// seven days, and no longer than until the next run at the terminal: then another version may run. Whether it was closed is known
// only to the browser (wwwroot/js/update-notice.js), so each device shows it once.
import { mayManageProtected } from '../../accounts/protected.ts';
import type { HostState } from '../../hosting/host-state.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Answer } from '../../update/web-files.ts';

const SHOWN_MS = 7 * 86_400_000;

/** What the line is made of; the script of the page has its words. */
export interface UpdateNotice {
    readonly last: Pick<Answer, 'id' | 'state' | 'result' | 'code' | 'from' | 'to' | 'needMb' | 'freeMb' | 'next' | 'message' | 'started' | 'finished'>;
    /** The version that runs */
    readonly version: string;
}

export interface NoticeOptions {
    readonly host: HostState;
    readonly db: DbAccess;
    readonly roles: readonly string[];
    readonly userId: number | null;
    readonly now: number;
}

/** null: there is nothing to say, or it is not for this visitor. */
export async function updateNotice({ host, db, roles, userId, now }: NoticeOptions): Promise<UpdateNotice | null> {
    if (host.uploads === undefined || !roles.includes('Admin')) return null;
    const last = await host.uploads.last();
    if (last === null || last === 'unreadable' || last.kind !== 'update' || last.state !== 'done' || last.finished === null) return null;
    const run = await host.uploads.lastRun();
    if (run !== null && run.finished !== null && Date.parse(run.finished) > Date.parse(last.finished)) return null;
    if (now - Date.parse(last.finished) >= SHOWN_MS || !db.read((d) => mayManageProtected(d, userId))) return null;
    const { id, state, result, code, from, to, needMb, freeMb, next, message, started, finished } = last;
    return { last: { id, state, result, code, from, to, needMb, freeMb, next, message, started, finished }, version: host.app.version };
}
