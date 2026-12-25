// What comes before every request to the updater from the browser (#103), an update or a certificate with other names: only an
// Admin, and on a site run by a provider only the first one, as for the mail settings; only over a connection that is secure
// enough; only where the updater takes such a request; and only while nothing else is under way. Nothing here is ever cached.
import type { Context } from 'hono';
import { mayManageProtected } from '../../accounts/protected.ts';
import { isHosted } from '../../activity/recent.ts';
import { busyWith } from '../../hosting/busy.ts';
import type { HostState } from '../../hosting/host-state.ts';
import { secureEnough, type RequestKind, type UpdaterState } from '../../hosting/updater.ts';
import { empty, jsonError } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused } from '../../lib/guard.ts';
import { clockTime, zoneOfPage } from '../../lib/zone.ts';
import { requestShell } from '../../pages/context.ts';
import { sessionUser } from '../../signin/logout.ts';
import type { SessionStore } from '../../signin/store.ts';
import { pausedUntil } from '../../update/web-state.ts';
import { language } from '../../visitor.ts';
import type { Texts, Translate } from '../texts/catalog.ts';
import { atWork, type Last, type Uploads } from './state.ts';

const ADMIN = ['Admin'];
const MINUTE = 60_000;

export interface GateOptions {
    readonly db: DbAccess | null;
    readonly sessions: SessionStore | null;
    readonly texts: Texts;
    readonly host: HostState;
    readonly now: () => number;
}

/** What a POST works with, once it is allowed at all. */
export interface Allowed {
    readonly t: Translate;
    readonly uploads: Uploads;
}

/** Why nothing can be asked for here, as the Settings page says it. */
function notHere(t: Translate, kind: RequestKind, state: Exclude<UpdaterState, 'ready'>): string {
    if (kind === 'cert') switch (state) {
        case 'dev': case 'none': return t('This certificate cannot be changed here.');
        case 'terminal': return `${t('The certificate is changed at the server:')} sudo itemlogistics-cert issue`;
        case 'restart': return t('After the next restart of the service, the certificate can be changed here.');
    }
    switch (state) {
        case 'dev': case 'none': return t('Updates are not installed here but where this server is managed.');
        case 'terminal': return `${t('Updates are installed at the server:')} sudo itemlogistics-update apply <file>`;
        case 'restart': return t('After the next restart of the service, updates can be installed here.');
    }
}

/** The end of root's pause after its last run, in ms since 1970; null when there is none now. */
function pauseOf(last: Last, now: number): number | null {
    const until = last === null || last === 'unreadable' ? null : pausedUntil({ until: last.next, failures: 0, blocked: [] }, new Date(now));
    return until === null ? null : Date.parse(until);
}

export function requestGate({ db, sessions, texts, host, now }: GateOptions) {
    /** null to go on: an Admin, and on a hosted site the first one. */
    const stopped = (c: Context): Response | null => {
        c.header('Cache-Control', 'no-store');
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        if (!isHosted()) return null;
        const id = sessions === null ? null : sessionUser(c.req.header('Cookie'), sessions);
        return db!.read((d) => mayManageProtected(d, id)) ? null : empty(c, 403);
    };

    const allowed = async (c: Context, kind: RequestKind): Promise<Response | Allowed> => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        if (!secureEnough(requestShell(c), host.app)) return jsonError(c, 403, kind === 'cert'
            ? t('The certificate can only be changed over HTTPS, or in a browser on the server itself.')
            : t('Updates can only be installed over HTTPS, or in a browser on the server itself.'));
        const state = host.updates?.(kind) ?? 'dev', { uploads } = host;
        if (state !== 'ready' || uploads === undefined) return jsonError(c, 409, notHere(t, kind, state === 'ready' ? 'dev' : state));
        await uploads.settle();
        return { t, uploads };
    };

    const underWay = (c: Context, t: Translate): Response => jsonError(c, 409, t('Another update or restore is under way. Try again when it is done.'));

    /** null to go on: nothing else is under way, and with pause, root takes requests again. */
    const kept = (c: Context, { t, uploads: { current } }: Allowed, last: Last, pause: boolean): Response | null => {
        if (current?.phase === 'uploading' || current?.phase === 'requested' || busyWith() !== null || atWork(last, now())) return underWay(c, t);
        const until = pause ? pauseOf(last, now()) : null;
        // The minute in which it is over: at the time that is named it has to work
        return until === null ? null : jsonError(c, 409,
            t('The server takes the next request from {0} on.', clockTime(zoneOfPage(requestShell(c)), Math.ceil(until / MINUTE) * MINUTE)));
    };

    return { stopped, allowed, underWay, kept };
}
