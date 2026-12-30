// The tab "Database" of the Settings page (#65 step 11) and its handlers, for
// admins only (handlers.ts). First it says which database is in use. The backup and the restore are for a SQLite file alone (#50): with
// PostgreSQL their cards are not there, and their handlers only say who makes the backup.
//   DownloadBackup   a complete copy of the data in use, inventory_backup_<yyyyMMdd_HHmmss>.db (restore/download.ts)
//   RestoreBackup    replaces all data with a backup, sent as the plain body (application/octet-stream) by
//                    browser/settings-database.ts. Any other body, also the form itself, is "No file selected." and is not read.
//   RestoreAnswer    {"location": ...}, the answer to a restore that was refused while its file was still on its way
//                    (restore-answers.ts); null: there is none
// With Accept: application/json the restore answers 200 {"location": ...} instead of the redirect, which a script would follow by
// itself and so load the page twice.
//
// One restore at a time, upload included, and none beside an update from the browser (hosting/busy.ts). Once the file is here, the work goes on without the visitor (restore/run.ts) and the
// log says how it ended. A restore ends every sign-in: this device gets a new one when its account is in the restored data.
import { closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { event } from '../../audit/events.ts';
import { HeadKeeper } from '../../audit/head-note.ts';
import { SERVER, whoOf } from '../../audit/who.ts';
import { databaseBytes, isFull, type SpaceProbe } from '../../db/backup.ts';
import { scalar, type Db } from '../../db/db.ts';
import { fileOf, hostText, type Place } from '../../db/place.ts';
import { busyWith, take } from '../../hosting/busy.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import { zoneOfPage } from '../../lib/zone.ts';
import { errorText } from '../../log.ts';
import { requestShell } from '../../pages/context.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { sheet } from '../../pages/sheet.ts';
import type { Run as RunCommand } from '../../restore/children.ts';
import { contentOf, makeBackup } from '../../restore/download.ts';
import { restoreInto, type Limits, type Outcome } from '../../restore/run.ts';
import { saveWho } from '../../restore/who-file.ts';
import { receive, removeFolder, roomIn, roomNow, transferFolder, type Room } from '../../restore/transfer.ts';
import { sessionCookie } from '../../signin/cookies.ts';
import { candidateTokens } from '../../signin/logout.ts';
import type { SignedIn } from '../../signin/store.ts';
import { storedKeys } from '../../stock/licence-key.ts';
import type { Translate } from '../texts/catalog.ts';
import { done, failed, jsonAnswer, signInAgain } from './answer.ts';
import { RestoreAnswers } from './restore-answers.ts';
import type { Request, Run, TabContent, View } from './types.ts';

const MB = 1024 * 1024;
/** The largest backup the page takes; routes/table.ts gives the front the same limit. */
export const MAX_BACKUP_BYTES = 4096 * MB;
const FILE = /^application\/octet-stream[ \t]*(;|$)/i;

/** The bytes a backup of this data has: without the pages that deleted rows left free, which the file keeps. */
const backupBytes = (db: Db): number =>
    (Number(scalar(db, 'PRAGMA page_count')) - Number(scalar(db, 'PRAGMA freelist_count'))) * Number(scalar(db, 'PRAGMA page_size'));

/** Said while there is still time: a backup of more than maxBytes cannot be restored on this page. */
function sizeWarning({ db, ctx: { texts: { t } } }: View, maxBytes: number): Html | '' {
    const bytes = backupBytes(db);
    return bytes <= maxBytes * 3 / 4 ? '' : html`
            <div class="il-note il-note-alarm" data-size-warning>
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
                <div>${t('The database has {0} MB. A backup can be restored here up to {1} MB. A keep time for the audit history makes it smaller.', Math.ceil(bytes / MB), Math.floor(maxBytes / MB))}</div>
            </div>`;
}

const N = (text: string): string => text;
const NOT_HERE = N('The backup is made on the database server. It cannot be downloaded or restored here.');

/** The licence keys (#459) that cannot be read with the file that is there now, as an alarm; '' when there are none. text: what else is said about the file. */
function unreadableNote({ ctx: { texts: { t, tn } } }: View, count: number, text: Html | '' = ''): Html | '' {
    return count === 0 ? '' : html`
            <div class="il-note il-note-alarm" data-licence-keys>
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
                <div><strong>${tn(count, '{0} licence key cannot be read.', '{0} licence keys cannot be read.')}</strong> ${t('The file licence.key in the data folder of this server is missing, damaged or another one. Put the right file back, or add its line to the file that is there.')}${text}</div>
            </div>`;
}

/** Only while a licence key is stored, whether the module is on or off. */
function licenceKeyNote(v: View): Html | '' {
    const { count, unreadable } = storedKeys(v.db, v.deps.db!.dataDir), { t } = v.ctx.texts;
    if (count === 0) return '';
    const text = t('The licence keys are encrypted in the backup. They can only be read with the file licence.key from the data folder of this server. It is not in the backup and needs a copy of its own.');
    return unreadable > 0 ? unreadableNote(v, unreadable, html` ${text}`) : html`
            <div class="il-note" data-licence-keys>
                <i class="bi bi-key" aria-hidden="true"></i>
                <div>${text}</div>
            </div>`;
}

/** Never the account of the database. */
function placeSheet(v: View, place: Place): Html {
    const { t } = v.ctx.texts;
    if (place.kind === 'sqlite') return sheet(t('Database in use'), html`
            <p class="il-set-say mb-0">${t('SQLite: one file on this server.')}</p>`);
    const { count, unreadable } = storedKeys(v.db, v.deps.db!.dataDir);
    return sheet(t('Database in use'), html`
            <p class="il-set-say">${t('PostgreSQL: {0} on {1}.', place.database, hostText(place))}</p>
            <p class="il-set-say${unreadable === 0 ? ' mb-0' : ''}">${t(NOT_HERE)} ${count === 0 ? t('Certificates and keys are in the data folder of this server and need a backup of their own.')
                : t('Certificates and keys are in the data folder of this server and need a backup of their own, also the file licence.key: without it the licence keys cannot be read.')}</p>${unreadableNote(v, unreadable)}`);
}

/** maxBytes: the tests give a smaller one. */
export const databaseTabFor = (maxBytes: number): TabContent => ({
    scripts: ({ deps }) => (deps.db!.place.kind === 'sqlite' ? ['/js/settings-database.js'] : []),
    body: (v) => {
        const { ctx: { texts: { t, THtml } }, raw } = v, { place } = v.deps.db!;
        if (place.kind === 'postgres') return placeSheet(v, place);
        return html`${placeSheet(v, place)}${sheet(t('Backup'), html`${sizeWarning(v, maxBytes)}${licenceKeyNote(v)}
            <p class="il-set-say">
                ${THtml('Downloads a consistent snapshot of the current database as a <code>.db</code> file.')}
                ${t('The app continues running normally during the backup.')}
            </p>
            <a href="/Settings?handler=DownloadBackup" class="btn il-btn il-btn-go">
                <i class="bi bi-download" aria-hidden="true"></i>${t('Download Backup')}
            </a>`)}${sheet(t('Restore from Backup'), html`
            <div class="il-note il-note-alarm">
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
                <div><strong>${t('This replaces all current data.')}</strong> ${t('Download a backup first.')} ${t('The server keeps the previous data as inventory.db.bak until the next restore.')}</div>
            </div>
            <form method="post" enctype="multipart/form-data" data-max-bytes="${maxBytes}"
                  onsubmit="return confirm(t('Replace the current database with this backup? Everything entered since the backup is then missing.') + ' ' + t('The server keeps the previous data as inventory.db.bak until the next restore.'))" action="/Settings?handler=RestoreBackup">
                <div class="il-form">
                    <label for="backup-file">${t('Backup File')} <span class="text-danger">*</span></label>
                    <div>
                        <input type="file" id="backup-file" name="backupFile" class="form-control" accept=".db" required />
                        <div class="form-text">${THtml('Must be a <code>.db</code> file created by the Download Backup function.')}</div>
                    </div>
                </div>
                <div class="il-set-go">
                    <button type="submit" class="btn il-btn il-btn-risk">
                        <i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>${t('Restore Database')}
                    </button>
                </div>
            ${tokenField(raw)}</form>`)}`;
    },
});
export const databaseTab: TabContent = databaseTabFor(MAX_BACKUP_BYTES);

/** Which folder has too little room, and how much, where that is known. */
function roomText(t: Translate, { folder, free, need, temporary = false }: Room): string {
    if (free >= need) return temporary
        ? t('There is too little room in the folder for temporary files {0}. Free some space and restore again. The data in use was not changed.', folder)
        : t('There is too little room in the data folder {0}. Free some space and restore again. The data in use was not changed.', folder);
    return temporary
        ? t('There is too little room in the folder for temporary files {0}: {1} MB are free, {2} MB are needed. Free some space and restore again. The data in use was not changed.', folder, free, need)
        : t('There is too little room in the data folder {0}: {1} MB are free, {2} MB are needed. Free some space and restore again. The data in use was not changed.', folder, free, need);
}

/** Why nothing was restored, in the admin's language. */
export function problemText(t: Translate, problem: NonNullable<Outcome>): string {
    switch (problem.code) {
        case 'not-intact': return t('This file is not an intact backup of ItemLogistics. Nothing was changed.');
        case 'room': case 'wipe-room': return roomText(t, problem.room);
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

/** The answer after a restore: this device goes on with a new sign-in, or its account is not in the restored data. */
function signedInAnew({ c, t, deps }: Request, own: SignedIn | null): Response {
    let token: string | null = null;
    try {
        if (own !== null && !c.req.raw.signal.aborted)
            token = deps.sessions!.start({ userId: own.userId, username: own.username, persistent: own.persistent, replaces: candidateTokens(c.req.header('Cookie')) });
    } catch (error) {
        deps.log('warn', 'no new sign-in after the restore', { event: 'restore-signin', error: errorText(error) });
    }
    if (own === null || token === null) return signInAgain(t('The data was restored. Sign in with the password of the restored data.'));
    const answer = done('database', t('Database restored successfully. A backup of the previous database was saved alongside it.'));
    answer.headers.append('Set-Cookie', sessionCookie(token, own.persistent, requestShell(c).https, deps.sessions!.now()));
    return answer;
}

/** For a script: the address in the body, with the cookies of the answer. */
function forScript({ c }: Request, answer: Response): Response {
    if (!/\bapplication\/json\b/i.test(c.req.header('Accept') ?? '')) return answer;
    const json = jsonAnswer({ location: answer.headers.get('Location') });
    for (const line of answer.headers.getSetCookie()) json.headers.append('Set-Cookie', line);
    return json;
}

export function databaseHandlers(parts: DatabaseParts = {}): { downloadBackup: Run; restoreAnswer: Run; restoreBackup: Run } {
    const maxBytes = parts.maxBytes ?? MAX_BACKUP_BYTES;
    const answers = new RestoreAnswers();
    const sending = ({ c }: Request): string | undefined => queryValue(c.req.url, 'sending');

    /** The checks before the upload, the upload, the restore. */
    async function restore(r: Request): Promise<Response> {
        const { c, t, deps } = r;
        const { log } = deps;
        const no = (text: string): Response => failed('database', text);
        const live = fileOf(deps.db!.place);
        const header = c.req.header('Content-Length');
        const length = header !== undefined && /^\d{1,15}$/.test(header) ? Number(header) : null;
        if (!FILE.test(c.req.header('Content-Type') ?? '') || length === 0) return no(t('No file selected.'));
        const tooLarge = (): Response => no(t('The file is larger than {0} MB.', Math.floor(maxBytes / MB)));
        if (length !== null && length > maxBytes) return tooLarge();
        // The file itself, and three times its size for bringing it up to date (db/backup.ts checkSpace)
        const bytes = length === null ? null : 4 * length;
        const full = (): Response => no(roomText(t, roomNow(dirname(live), bytes, parts.statfs)));
        let own: SignedIn | null, folder: string | null = null;
        try {
            const { enough, ...room } = roomIn(dirname(live), bytes ?? 0, parts.statfs);
            if (!enough) return no(roomText(t, room));
            folder = transferFolder(live);
            const upload = join(folder, 'upload.db');
            const received = await receive(c.req.raw.body, upload, maxBytes, length);
            log(received === 'received' ? 'info' : 'warn', 'a backup was uploaded', { event: 'restore-upload', result: received, bytes: databaseBytes(upload) });
            switch (received) {
                case 'empty': return no(t('No file selected.'));
                case 'cut': return no(t('The upload was not complete. Nothing was changed.'));
                case 'large': return tooLarge();
                case 'full': return full();
                case 'received':
            }
            own = ownSignIn(r);
            // For the entry of the restore in the audit history, which the command writes (restore/command.ts)
            saveWho(folder, { who: whoOf(c), version: deps.app.version });
            const problem = await restoreInto(live, upload, { log, ...parts });
            if (problem !== null) {
                log('error', 'the restore ended without new data', { event: 'restore-ended', result: problem.code });
                return no(problemText(t, problem));
            }
        } catch (error) {
            // From the disk, before or without a copy: restoreInto throws nothing once the data in use is the new one
            log('error', 'the restore did not work', { event: 'restore-ended', result: isFull(error) ? 'room' : 'failed', error: errorText(error) });
            if (isFull(error)) return full();
            return no(problemText(t, { code: 'failed' }));
        } finally {
            if (folder !== null) removeFolder(folder, log);
        }
        r.saved();
        log('info', 'all data was replaced by a backup', { event: 'restore-ended', result: 'restored', user: r.visitor.id });
        // The index of the search is not in a backup: this write begins it (modules/search/keep.ts); should it fail, the next write or search does
        r.deps.db!.write(SERVER, () => undefined).catch(() => {});
        void new HeadKeeper(r.deps.db!, deps.app.version, log).keep();
        return signedInAnew(r, own);
    }

    return {
        async downloadBackup({ c, t, deps }) {
            if (deps.db!.place.kind === 'postgres') return failed('database', t(NOT_HERE));
            // First its entry in the audit history, which is so in the backup too; a busy database: 503 and no file
            if (c.req.method !== 'HEAD') await event(deps.db!, whoOf(c), { action: 'BackupDownloaded' }, { signal: c.req.raw.signal });
            const made = await makeBackup(fileOf(deps.db!.place), c.req.raw.signal, { log: deps.log, ...parts });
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

        restoreAnswer: (r) => jsonAnswer({ location: answers.get(r.visitor.account, sending(r)) }),

        async restoreBackup(r) {
            const keep = answers.begin(r.visitor.account, sending(r));
            // Every refusal, kept before it is sent: the page may still be sending its file
            const refused = (answer: Response): Response => {
                const location = answer.headers.get('Location')!;
                if (location.startsWith('/Settings?tab=database&error=')) keep(location);
                return forScript(r, answer);
            };
            if (r.deps.db!.place.kind === 'postgres') return refused(failed('database', r.t(NOT_HERE)));
            const release = take('restore');
            if (release === null) return refused(failed('database', busyWith() === 'restore'
                ? r.t('Another backup is being restored right now. Try again when it is done.')
                : r.t('Another update or restore is under way. Try again when it is done.')));
            try {
                return refused(await restore(r));
            } finally {
                release();
            }
        },
    };
}

export const { downloadBackup, restoreAnswer, restoreBackup } = databaseHandlers();
