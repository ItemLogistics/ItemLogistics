// An update from the browser (#103, docs/offline-updates.md, section 4.3), for Admins; on a site run by a provider only for the
// first one, as for the mail settings. Nothing here is ever cached.
//   POST /api/updates/signature      the .sig.json as the body: 200 {id, from, to, size, notes}
//   POST /api/updates/package/{id}   the .tar.gz as the body: 200 {ready: true}
//   POST /api/updates/{id}/install   202 {id}; the request to the updater is written last (update/web-files.ts)
//   POST /api/updates/{id}/discard   204; the files go
//   GET  /api/updates/status         200 {version, here, upload, waiting, until, last, run}; it only reads
// The front has checked the sign-in, the role and the token before a byte of the body is read. Then the connection has to be
// secure enough, an update has to be possible here, and nothing else may be under way (409): only an upload on its way, a
// requested update and a restore keep others out. An upload left lying may be replaced or discarded by every Admin.
// An id from the address is only compared with the one that is known, and never becomes part of a path before that.
//
// A page of an older version may ask for the status while it waits for the new server: its fields only gain others.
import type { Context, Hono } from 'hono';
import { mayManageProtected } from '../../accounts/protected.ts';
import { isHosted } from '../../activity/recent.ts';
import { SERVER_REQUEST } from '../../audit/setting-values.ts';
import { whoOf } from '../../audit/who.ts';
import type { SpaceProbe } from '../../db/backup.ts';
import { busyWith, take } from '../../hosting/busy.ts';
import type { HostState } from '../../hosting/host-state.ts';
import { secureEnough, type UpdaterState } from '../../hosting/updater.ts';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { bodyUpTo } from '../../lib/json-body.ts';
import { setValue } from '../../lib/settings.ts';
import { clockTime, zoneOfPage } from '../../lib/zone.ts';
import { errorText } from '../../log.ts';
import { requestShell } from '../../pages/context.ts';
import { sessionUser } from '../../signin/logout.ts';
import { isBusy, type Log, type SessionStore } from '../../signin/store.ts';
import { builtInKeys, type TrustedKey } from '../../update/keys.ts';
import type { Manifest } from '../../update/rules.ts';
import { MAX_SIG_FILE } from '../../update/verify.ts';
import { pausedUntil } from '../../update/web-state.ts';
import { language, user } from '../../visitor.ts';
import type { Texts, Translate } from '../texts/catalog.ts';
import { atWork, isWaiting, TAKE_BACK_MS, type Last, type Phase, type Upload, type Uploads } from './state.ts';
import { takePackage, takeSignature } from './upload.ts';

const ADMIN = ['Admin'];
const MINUTE = 60_000;

export interface UpdateRouteOptions {
    readonly db: DbAccess | null;
    readonly sessions: SessionStore | null;
    readonly texts: Texts;
    readonly host: HostState;
    readonly log: Log;
    readonly now: () => number;
    /** The tests give their own */
    readonly keys?: readonly TrustedKey[];
    readonly statfs?: SpaceProbe;
}

/** Why no update can be asked for here, as Settings > App Info says it. */
function notHere(t: Translate, state: Exclude<UpdaterState, 'ready'>): string {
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

const notesFor = (c: Context, { notes }: Manifest): string => (language(c) === 'de' ? notes.de || notes.en : notes.en || notes.de);
const iso = (ms: number): string => new Date(ms).toISOString();

export function registerUpdateRoutes(app: Hono, o: UpdateRouteOptions): void {
    const { db, sessions, texts, host, log, now } = o;
    const version = host.app.version;

    /** null to go on: an Admin, and on a hosted site the first one. */
    const stopped = (c: Context): Response | null => {
        c.header('Cache-Control', 'no-store');
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        if (!isHosted()) return null;
        const id = sessions === null ? null : sessionUser(c.req.header('Cookie'), sessions);
        return db!.read((d) => mayManageProtected(d, id)) ? null : empty(c, 403);
    };

    /** What a POST works with, once it is allowed at all. */
    const allowed = async (c: Context): Promise<Response | { readonly t: Translate; readonly uploads: Uploads }> => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        if (!secureEnough(requestShell(c), host.app))
            return jsonError(c, 403, t('Updates can only be installed over HTTPS, or in a browser on the server itself.'));
        const state = host.updates?.() ?? 'dev', { uploads } = host;
        if (state !== 'ready' || uploads === undefined) return jsonError(c, 409, notHere(t, state === 'ready' ? 'dev' : state));
        await uploads.settle();
        return { t, uploads };
    };

    const underWay = (c: Context, t: Translate): Response => jsonError(c, 409, t('Another update or restore is under way. Try again when it is done.'));
    const gone = (c: Context, t: Translate): Response => jsonError(c, 409, t('This upload is no longer there. Choose the files again.'));

    /** null to go on: nothing else is under way, and with pause, root takes requests again. */
    const kept = (c: Context, t: Translate, { current }: Uploads, last: Last, pause: boolean): Response | null => {
        if (current?.phase === 'uploading' || current?.phase === 'requested' || busyWith() !== null || atWork(last, now())) return underWay(c, t);
        const until = pause ? pauseOf(last, now()) : null;
        // The minute in which it is over: at the time that is named it has to work
        return until === null ? null : jsonError(c, 409,
            t('The server takes the next request from {0} on.', clockTime(zoneOfPage(requestShell(c)), Math.ceil(until / MINUTE) * MINUTE)));
    };

    /** The upload of the address when it is in one of these phases. */
    const known = (c: Context, { current }: Uploads, ...phases: readonly Phase[]): Upload | null =>
        (current !== null && current.id === c.req.param('id') && phases.includes(current.phase) ? current : null);

    app.post('/api/updates/signature', async (c) => {
        const go = await allowed(c);
        if (go instanceof Response) return go;
        const { t, uploads } = go;
        const early = kept(c, t, uploads, await uploads.last(), true);
        if (early !== null) return early;
        const bytes = await bodyUpTo(c.req.raw, MAX_SIG_FILE);
        if (bytes === null) return jsonError(c, 413, t('This is not a signature file of an ItemLogistics release (.sig.json).'));
        // Once more, as the body may have taken its time; from here on nothing is awaited
        const late = kept(c, t, uploads, await uploads.last(), true);
        if (late !== null) return late;
        const taken = takeSignature(t, uploads, bytes, { version, keys: o.keys ?? builtInKeys(), by: user(c)?.username ?? null, statfs: o.statfs });
        if ('status' in taken) return jsonError(c, taken.status, taken.text);
        const manifest = taken.manifest!;
        log('info', 'the signature file of an update was accepted', { event: 'update-signature', from: version, to: manifest.version, user: user(c)?.id ?? null });
        return ok(c, { id: taken.id, from: version, to: manifest.version, size: manifest.file.size, notes: notesFor(c, manifest) });
    });

    app.post('/api/updates/package/:id', async (c) => {
        const go = await allowed(c);
        if (go instanceof Response) return go;
        const { t, uploads } = go;
        const stop = kept(c, t, uploads, await uploads.last(), false);
        if (stop !== null) return stop;
        const upload = known(c, uploads, 'accepted', 'checked');
        if (upload === null || upload.manifest === null) return gone(c, t);
        const header = c.req.header('Content-Length');
        const length = header !== undefined && /^\d{1,15}$/.test(header) ? Number(header) : null;
        const no = await takePackage(t, uploads, { ...upload, manifest: upload.manifest }, { body: c.req.raw.body, length, statfs: o.statfs },
            (result) => log(result === 'received' ? 'info' : 'warn', 'the package of an update was uploaded', { event: 'update-upload', result, to: upload.manifest!.version }));
        return no === null ? ok(c, { ready: true }) : jsonError(c, no.status, no.text);
    });

    app.post('/api/updates/:id/install', async (c) => {
        const go = await allowed(c);
        if (go instanceof Response) return go;
        const { t, uploads } = go;
        const stop = kept(c, t, uploads, await uploads.last(), true);
        if (stop !== null) return stop;
        const upload = known(c, uploads, 'checked');
        if (upload === null || upload.manifest === null || !uploads.isWhole(upload)) return gone(c, t);
        const release = take('update');
        if (release === null) return underWay(c, t);
        const to = upload.manifest.version;
        uploads.claim(upload, release);
        try {
            // First the entry of the audit history: so it is also in the backup, and in the data after a way back
            await db!.write(whoOf(c), (d) => setValue(d, SERVER_REQUEST, JSON.stringify({ kind: 'update', from: version, to, at: iso(now()) }), new Date(now())), bookingTime(c));
            log('info', 'an update was asked for in the browser', { event: 'update-requested', from: version, to, user: user(c)?.id ?? null });
            uploads.request(upload);
        } catch (error) {
            uploads.unclaim();
            if (!isBusy(error)) throw error;
            log('warn', 'an update was not asked for in time', { event: 'update-not-requested', to, error: errorText(error) });
            return jsonError(c, 503, t('The data is in use right now. Try again.'));
        }
        return ok(c, { id: upload.id }, 202);
    });

    app.post('/api/updates/:id/discard', async (c) => {
        const go = await allowed(c);
        if (go instanceof Response) return go;
        const { t, uploads } = go;
        if (known(c, uploads, 'uploading', 'requested') !== null) return underWay(c, t);
        if (known(c, uploads, 'accepted', 'checked', 'withdrawn') === null) return gone(c, t);
        uploads.discard();
        return c.body(null, 204);
    });

    const uploadJson = (c: Context, upload: Upload | null): Json => {
        if (upload === null) return null;
        const { id, kind, manifest, by, at, phase } = upload;
        return {
            id, kind, from: manifest === null ? null : version, to: manifest?.version ?? null, size: manifest?.file.size ?? null,
            notes: manifest === null ? null : notesFor(c, manifest), by, at: iso(at), phase,
        };
    };

    app.get('/api/updates/status', async (c) => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const { uploads } = host;
        const last = await uploads?.last() ?? null, run = await uploads?.lastRun() ?? null;
        const upload = uploads?.shown(last) ?? null, waiting = isWaiting(upload, last, now());
        return ok(c, {
            version, here: { state: host.updates?.() ?? 'dev', secure: secureEnough(requestShell(c), host.app) },
            upload: uploadJson(c, upload), waiting, until: waiting ? iso(upload!.at + TAKE_BACK_MS) : null,
            last: last === 'unreadable' ? { state: last } : last === null ? null : { ...last }, run: run === null ? null : { ...run },
        });
    });
}
