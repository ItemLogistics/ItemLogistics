// The tab "Database" of the Settings page (#65 step 11), a 1:1 port of its part of Index.cshtml, and its two handlers, for
// admins only (handlers.ts):
//   DownloadBackup   a complete copy of the data in use, inventory_backup_<yyyyMMdd_HHmmss>.db (restore/download.ts)
//   RestoreBackup    replaces all data with a backup, sent as the plain body (application/octet-stream) by
//                    wwwroot/js/settings-database.js. Any other body, also the form itself, is "No file selected." and is not read.
// With Accept: application/json the restore answers 200 {"location": ...} instead of the redirect, which a script would follow by
// itself and so load the page twice.
//
// One restore at a time, upload included. Once the file is here, the work goes on without the visitor (restore/run.ts) and the
// log says how it ended. A restore ends every sign-in: this device gets a new one when its account is in the restored data.
import { closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { databaseBytes, type SpaceProbe } from '../../db/backup.ts';
import { askReload, TUNNELS_KEY } from '../../lib/reload.ts';
import { UPDATES_KEY } from '../../lib/update-check.ts';
import { switchOn } from '../../lib/settings.ts';
import { zoneOfPage } from '../../lib/zone.ts';
import { errorText } from '../../log.ts';
import { requestShell } from '../../pages/context.ts';
import { html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import type { Run as RunCommand } from '../../restore/children.ts';
import { contentOf, makeBackup } from '../../restore/download.ts';
import { restoreInto, type Limits, type Outcome } from '../../restore/run.ts';
import { receive, removeFolder, roomIn, transferFolder, type Room } from '../../restore/transfer.ts';
import { deletion, oldCookieNames, parseCookies, sessionCookie } from '../../signin/cookies.ts';
import { candidateTokens } from '../../signin/logout.ts';
import { OLD_COOKIES } from '../../signin/pages/login.ts';
import type { SignedIn } from '../../signin/store.ts';
import type { Translate } from '../texts/catalog.ts';
import { done, failed, jsonAnswer, signInAgain } from './answer.ts';
import type { Request, Run, TabContent } from './types.ts';

const MB = 1024 * 1024;
/** The largest backup the page takes; routes/forwarded.ts gives the .NET app the same limit. */
export const MAX_BACKUP_BYTES = 1024 * MB;
const FILE = /^application\/octet-stream[ \t]*(;|$)/i;

export const databaseTab: TabContent = {
    scripts: ['/js/settings-database.js'],
    body: ({ ctx: { texts: { t, THtml } }, raw }) => html`
    <div class="row g-4" style="max-width: 620px;">

        <div class="col-12">
            <div class="card">
                <div class="card-header fw-semibold"><i class="bi bi-download me-2"></i>${t('Backup')}</div>
                <div class="card-body">
                    <p class="text-muted small mb-3">
                        ${THtml('Downloads a consistent snapshot of the current database as a <code>.db</code> file.')}
                        ${t('The app continues running normally during the backup.')}
                    </p>
                    <a href="/Settings?handler=DownloadBackup" class="btn btn-primary">
                        <i class="bi bi-download me-1"></i> ${t('Download Backup')}
                    </a>
                </div>
            </div>
        </div>

        <div class="col-12">
            <div class="card border-warning">
                <div class="card-header fw-semibold text-warning"><i class="bi bi-upload me-2"></i>${t('Restore from Backup')}</div>
                <div class="card-body">
                    <div class="alert alert-warning py-2 small mb-3">
                        <i class="bi bi-exclamation-triangle-fill me-1"></i>
                        <strong>${t('This replaces all current data.')}</strong> ${t('Download a backup first. This action cannot be undone.')}
                    </div>
                    <form method="post" enctype="multipart/form-data" data-max-bytes="${MAX_BACKUP_BYTES}"
                          onsubmit="return confirm(t('Replace the current database with this backup? All data since the backup will be lost.'))" action="/Settings?handler=RestoreBackup">
                        <div class="mb-3">
                            <label class="form-label fw-semibold">${t('Backup File')} <span class="text-danger">*</span></label>
                            <input type="file" name="backupFile" class="form-control" accept=".db" required />
                            <div class="form-text">${THtml('Must be a <code>.db</code> file created by the Download Backup function.')}</div>
                        </div>
                        <button type="submit" class="btn btn-danger">
                            <i class="bi bi-arrow-counterclockwise me-1"></i> ${t('Restore Database')}
                        </button>
                    ${tokenField(raw)}</form>
                </div>
            </div>
        </div>

    </div>`,
};

const roomText = (t: Translate, { folder, free, need }: Room): string =>
    t('The uploaded backup could not be brought up to date: {0} has {1} MB free, {2} MB are needed. Free some space and restore again. The data in use was not changed.', folder, free, need);

/** Why nothing was restored, in the admin's language. */
export function problemText(t: Translate, problem: NonNullable<Outcome>): string {
    switch (problem.code) {
        case 'not-intact': return t('This file is not an intact backup of Inventory Store. Nothing was changed.');
        case 'room': return roomText(t, problem.room);
        case 'wipe-room': return t('The uploaded backup could not be rebuilt: {0} has {1} MB free, {2} MB are needed. Free some space and restore again. The data in use was not changed.',
            problem.room.folder, problem.room.free, problem.room.need);
        case 'wipe-failed': return t("The uploaded backup could not be rebuilt. Restore it again; the server's log names the reason. The data in use was not changed.");
        case 'timeout': return t('The restore took too long and was stopped. Nothing was changed.');
        case 'refused': return t('Restore failed: {0}', problem.reason);
        case 'open': return t('Restore failed: {0}', t("the server's log names the reason"));
        case 'failed': return t("The restore did not work. Nothing was changed; the server's log names the reason.");
    }
}

/** yyyyMMdd_HHmmss in the zone of the site. */
function stamp(zone: string, now: number): string {
    const part = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(now).map(({ type, value }) => [type, value]));
    return `${part['year']}${part['month']}${part['day']}_${part['hour']}${part['minute']}${part['second']}`;
}

/** The tests give some of these. */
export interface DatabaseParts {
    readonly run?: RunCommand;
    readonly limits?: Partial<Limits>;
    readonly statfs?: SpaceProbe;
    readonly maxBytes?: number;
}

/** The sign-in of this device, looked up before its row goes with the old data; null when it cannot be read. */
function ownSignIn({ c, deps }: Request): SignedIn | null {
    try {
        for (const token of candidateTokens(c.req.header('Cookie'))) {
            const known = deps.sessions?.check(token) ?? null;
            if (known !== null) return known;
        }
    } catch (error) {
        deps.log('warn', 'the sign-in could not be read before a restore', { event: 'restore-signin', error: errorText(error) });
    }
    return null;
}

/** What the .NET app and the tunnel have to learn after every restore, also when nobody waits for the answer any more. */
async function tellOthers({ deps }: Request): Promise<void> {
    askReload('timezone');
    try {
        const [updates, tunnels] = deps.db!.read((d) => [switchOn(d, UPDATES_KEY), switchOn(d, TUNNELS_KEY)]);
        if (!updates) askReload('updates');
        if (!tunnels) await deps.host.stopTunnel();
    } catch (error) {
        deps.log('error', 'a running tunnel could not be stopped after a restore', { event: 'restore-tunnel', error: errorText(error) });
    }
}

/** The answer after a restore: this device goes on with a new sign-in, or its account is not in the restored data. */
function signedInAnew({ c, t, deps }: Request, own: SignedIn | null): Response {
    const cookies = c.req.header('Cookie');
    let token: string | null = null;
    try {
        if (own !== null && !c.req.raw.signal.aborted)
            token = deps.sessions!.start({ userId: own.userId, username: own.username, persistent: own.persistent, replaces: candidateTokens(cookies) });
    } catch (error) {
        deps.log('warn', 'no new sign-in after the restore', { event: 'restore-signin', error: errorText(error) });
    }
    if (own === null || token === null) return signInAgain(c, t('The data was restored. Sign in with the password of the restored data.'));
    const answer = done('database', t('Database restored successfully. A backup of the previous database was saved alongside it.'));
    for (const line of [sessionCookie(token, own.persistent, requestShell(c).https, deps.sessions!.now()),
        ...oldCookieNames(parseCookies(cookies)).slice(0, OLD_COOKIES).map(deletion)]) answer.headers.append('Set-Cookie', line);
    return answer;
}

/** For a script: the address in the body, with the cookies of the answer. */
function forScript({ c }: Request, answer: Response): Response {
    if (!/\bapplication\/json\b/i.test(c.req.header('Accept') ?? '')) return answer;
    const json = jsonAnswer({ location: answer.headers.get('Location') });
    for (const line of answer.headers.getSetCookie()) json.headers.append('Set-Cookie', line);
    return json;
}

let restoring = false;

export function databaseHandlers(parts: DatabaseParts = {}): { downloadBackup: Run; restoreBackup: Run } {
    const maxBytes = parts.maxBytes ?? MAX_BACKUP_BYTES;

    /** The checks before the upload, the upload, the restore. */
    async function restore(r: Request): Promise<Response> {
        const { c, t, deps } = r;
        const { log } = deps;
        const no = (text: string): Response => failed('database', text);
        const live = deps.db!.file;
        const header = c.req.header('Content-Length');
        const length = header !== undefined && /^\d{1,15}$/.test(header) ? Number(header) : null;
        if (!FILE.test(c.req.header('Content-Type') ?? '') || length === 0) return no(t('No file selected.'));
        const tooLarge = (): Response => no(t('The file is larger than {0} MB.', Math.floor(maxBytes / MB)));
        if (length !== null && length > maxBytes) return tooLarge();
        let own: SignedIn | null, folder: string | null = null;
        try {
            // The file itself, and three times its size for bringing it up to date (db/backup.ts checkSpace)
            const { enough, ...room } = roomIn(dirname(live), 4 * (length ?? 0), parts.statfs);
            if (!enough) return no(roomText(t, room));
            folder = transferFolder(live);
            const upload = join(folder, 'upload.db');
            const received = await receive(c.req.raw.body, upload, maxBytes, length);
            log(received === 'received' ? 'info' : 'warn', 'a backup was uploaded', { event: 'restore-upload', result: received, bytes: databaseBytes(upload) });
            switch (received) {
                case 'empty': return no(t('No file selected.'));
                case 'cut': return no(t('The upload was not complete. Nothing was changed.'));
                case 'large': return tooLarge();
                case 'full': return no(roomText(t, { ...room, free: roomIn(dirname(live), 0, parts.statfs).free }));
                case 'received':
            }
            own = ownSignIn(r);
            const problem = await restoreInto(live, upload, { log, ...parts });
            if (problem !== null) {
                log('error', 'the restore ended without new data', { event: 'restore-ended', result: problem.code });
                return no(problemText(t, problem));
            }
        } catch (error) {
            // From the disk, before or without a copy: restoreInto throws nothing once the data in use is the new one
            log('error', 'the restore did not work', { event: 'restore-ended', result: 'failed', error: errorText(error) });
            return no(problemText(t, { code: 'failed' }));
        } finally {
            if (folder !== null) removeFolder(folder, log);
        }
        r.saved();
        log('info', 'all data was replaced by a backup', { event: 'restore-ended', result: 'restored', user: r.visitor.id });
        await tellOthers(r);
        return signedInAnew(r, own);
    }

    return {
        async downloadBackup({ c, t, deps }) {
            const made = await makeBackup(deps.db!.file, c.req.raw.signal, { log: deps.log, ...parts });
            if (made === 'left') return new Response(null, { status: 400 });
            if (made === 'failed') return failed('database', t('Backup failed: {0}', t("the server's log names the reason")));
            if ('room' in made)
                return failed('database', t('Backup failed: {0}', t('{0} has {1} MB free, {2} MB are needed', made.room.folder, made.room.free, made.room.need)));
            const name = `inventory_backup_${stamp(zoneOfPage(requestShell(c)), deps.now())}.db`;
            const headers = {
                'Content-Type': 'application/octet-stream', 'Content-Length': String(made.bytes),
                'Content-Disposition': `attachment; filename=${name}; filename*=UTF-8''${name}`,
            };
            if (c.req.method === 'HEAD') {
                closeSync(made.fd);
                return new Response(null, { headers });
            }
            return new Response(contentOf(made.fd), { headers });
        },

        async restoreBackup(r) {
            if (restoring) return forScript(r, failed('database', r.t('Another backup is being restored right now. Try again when it is done.')));
            restoring = true;
            try {
                return forScript(r, await restore(r));
            } finally {
                restoring = false;
            }
        },
    };
}

export const { downloadBackup, restoreBackup } = databaseHandlers();
