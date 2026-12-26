// The tab "Database" of the Settings page (modules/settings/database.ts, #65 step 11): the page against its record, the
// download, and the restore as a request: what is refused before anything is read, an upload that is cut off or too large, the
// new sign-in, two at once, a visitor who leaves. The restore itself is in restore-*.test.ts.
import assert from 'node:assert/strict';
import fs, { existsSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { serve } from '@hono/node-server';
import { readNote } from '../src/db/audit-head-file.ts';
import { take } from '../src/hosting/busy.ts';
import { failed } from '../src/modules/settings/answer.ts';
import { databaseHandlers, databaseTabFor, MAX_BACKUP_BYTES, type DatabaseParts } from '../src/modules/settings/database.ts';
import { TABS } from '../src/modules/settings/tabs.ts';
import type { View } from '../src/modules/settings/types.ts';
import { runner, type Run } from '../src/restore/children.ts';
import { backupCommand } from '../src/restore/command.ts';
import { sessionCookie } from '../src/signin/cookies.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { execute, fileOf, folderOf, openDb } from './any-db.ts';
import { indexState } from './db-helpers.ts';
import { recorded } from './contract-records.ts';
import { rows, setting, until } from './notify-helpers.ts';
import { assets, fingerprintLib } from './pages-helpers.ts';
import { backupOf, change, intact, value } from './restore-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { NOW, SAM } from './signin-helpers.ts';

type Teardown = { after(fn: () => void): void };
const RESTORED = '/Settings?tab=database&success=Database%20restored%20successfully.%20A%20backup%20of%20the%20previous%20database%20was%20saved%20alongside%20it.';
const said = (text: string): string => failed('database', text).headers.get('location')!;
const AGAIN = 'Free some space and restore again. The data in use was not changed.';
const NOCHMAL = 'Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.';
const NO_FILE = said('No file selected.');

function database(t: Teardown, parts: DatabaseParts = {}) {
    const { downloadBackup, restoreAnswer, restoreBackup } = databaseHandlers(parts);
    const s = settingsApp(t, { tables: {
        tabs: TABS, get: { DownloadBackup: { roles: ['Admin'], run: downloadBackup }, RestoreAnswer: { roles: ['Admin'], run: restoreAnswer } }, post: { RestoreBackup: { roles: ['Admin'], run: restoreBackup, body: 'raw' } },
    } });
    const sessions = createSessionStore(s.file, { now: () => NOW });
    const transfers = join(folderOf(s.file), 'backups', 'transfer');
    return {
        ...s, sessions,
        /** The cookie of a new sign-in */
        cookie(user: { id: number; username: string } = { id: 1, username: 'alex' }, persistent = false): string {
            const token = sessions.start({ userId: user.id, username: user.username, persistent, replaces: [] })!;
            return sessionCookie(token, persistent, false, NOW).split(';')[0]!;
        },
        left: (): string[] => (existsSync(transfers) ? readdirSync(transfers) : []),
        /** Sends a file as the page's script does; without json as the contract test */
        send(body: Uint8Array | ReadableStream<Uint8Array> | null, { json = false, length, signal, sending, ...a }: Ask & { json?: boolean; length?: number; signal?: AbortSignal; sending?: string } = {}): Promise<Response> {
            const size = length ?? (body instanceof Uint8Array ? body.length : undefined);
            const plain = s.request(`?handler=RestoreBackup${sending === undefined ? '' : `&sending=${sending}`}`, { ...a, method: 'POST', headers: {
                'Content-Type': 'application/octet-stream', ...(size === undefined ? {} : { 'Content-Length': String(size) }),
                ...(json ? { Accept: 'application/json' } : {}), ...a.headers,
            } });
            return Promise.resolve(s.app.request(new Request(plain, { body, duplex: 'half', ...(signal === undefined ? {} : { signal }) } as RequestInit)));
        },
    };
}
const where = (res: Response): string | null => res.headers.get('location');

test('the page of every role is the recorded one, and its form has the mark for the script that sends it', async (t) => {
    const { ask } = settingsApp(t);
    for (const [identity, roles] of Object.entries({ admin: 'Admin', manager: 'Manager', viewer: 'Viewer' })) for (const lang of ['en', 'de']) {
        const page = await (await ask('?tab=database', { roles, lang })).text();
        const key = `settings-database|${identity}|${lang}`;
        const { record } = fingerprintLib.fingerprint(page);
        const want = recorded('fingerprints', key).fingerprint as unknown as { body: string; scripts: string };
        assert.deepEqual([record.body, record.scripts], [want.body, want.scripts], key);
        assert.equal(page.includes(assets.asset('/js/settings-database.js')), identity === 'admin');
        assert.equal(page.includes(` data-max-bytes="${MAX_BACKUP_BYTES}"`), identity === 'admin');
    }
});

test('a database of more than three quarters of what can be restored here: a warning above the download, until rows are gone', async (t) => {
    let max = 0;
    const tabs = TABS.map((tab) => (tab.key === 'database' ? { ...tab, body: (v: View) => databaseTabFor(max).body(v) } : tab));
    const s = settingsApp(t, { tables: { tabs, get: {}, post: {} } });
    change(fileOf(s.file), 'CREATE TABLE Filler (x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9) INSERT INTO Filler SELECT zeroblob(1048576) FROM n');
    const size = (pages: string): number => Number(value(fileOf(s.file), `SELECT (${pages}) * page_size FROM pragma_page_count, pragma_freelist_count, pragma_page_size`));
    const bytes = size('page_count - freelist_count'), file = size('page_count');
    const page = async (lang = 'en', roles = 'Admin'): Promise<string> => (await s.ask('?tab=database', { lang, roles })).text();
    max = Math.ceil(bytes / 3 * 4);
    assert.ok(!(await page()).includes('data-size-warning'), 'exactly three quarters');
    max -= 4;
    const [mb, most] = [Math.ceil(bytes / 1048576), Math.floor(max / 1048576)], en = await page();
    assert.ok(en.includes(`<div>The database has ${mb} MB. A backup can be restored here up to ${most} MB. A keep time for the audit history makes it smaller.</div>`));
    assert.ok(en.indexOf('data-size-warning') < en.indexOf('handler=DownloadBackup'));
    assert.ok((await page('de')).includes(`Die Datenbank hat ${mb} MB. Eine Sicherung lässt sich hier bis ${most} MB einspielen.`));
    assert.ok(!(await page('en', 'Manager')).includes('data-size-warning'));
    // The file keeps its size when rows go, a backup does not
    change(fileOf(s.file), 'DELETE FROM Filler');
    assert.ok(size('page_count') === file && size('freelist_count') > 9 * 1048576);
    assert.ok(!(await page()).includes('data-size-warning'));
});

test('the download: a complete copy with its name and length, and nothing is left behind', async (t) => {
    const s = database(t);
    const res = await s.ask('?handler=DownloadBackup');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.match(res.headers.get('content-disposition')!, /^attachment; filename=(inventory_backup_\d{8}_\d{6}\.db); filename\*=UTF-8''\1$/);
    assert.deepEqual(s.left(), [], 'the folder is gone while the file is still sent');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get('content-length'), String(bytes.length));
    assert.ok(bytes.toString('latin1').startsWith('SQLite format 3\0'));
    // In the zone of the site
    const two = await Promise.all([s.ask('?handler=DownloadBackup', { shell: { zone: 'Asia/Tokyo' } }), s.ask('?handler=DownloadBackup', { method: 'HEAD' })]);
    assert.deepEqual(two.map((r) => /inventory_backup_\w+/.exec(r.headers.get('content-disposition')!)![0]), ['inventory_backup_20261215_210000', 'inventory_backup_20261215_130000']);
    await two[0]!.arrayBuffer();
    assert.deepEqual(s.left(), []);
    // Only for admins
    for (const roles of ['Manager', 'Viewer']) assert.equal(where(await s.ask('?handler=DownloadBackup', { roles })), '/Auth/Login');
});

// From the .NET app's DatabaseBackupTests (ABackup_HasWhatIsStillInTheWal)
test('the download has what is still only in the -wal file', async (t) => {
    const s = database(t);
    // Open during the download, so nothing moves the row into the file itself
    const writer = openDb(s.file);
    try {
        execute(writer, "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; INSERT INTO Categories (Name, LocationRequired) VALUES ('Only in the wal', 0)");
        assert.ok(!readFileSync(fileOf(s.file)).includes('Only in the wal'), 'the row is not in the file yet');
        const bytes = Buffer.from(await (await s.ask('?handler=DownloadBackup')).arrayBuffer());
        const copy = join(folderOf(s.file), 'downloaded.db');
        writeFileSync(copy, bytes);
        const db = openDb(copy, { readOnly: true });
        assert.equal(db.prepare("SELECT count(*) AS n FROM Categories WHERE Name = 'Only in the wal'").get()!['n'], 1);
        db.close();
    } finally {
        writer.close();
    }
});

test('a download nobody reads to its end: the file is closed; one never read at all does not end the server', async (t) => {
    const s = database(t);
    const open = (): number => readdirSync('/proc/self/fd').filter((fd) => {
        try {
            return readlinkSync(`/proc/self/fd/${fd}`).startsWith(folderOf(s.file)) && readlinkSync(`/proc/self/fd/${fd}`).includes('backup.db');
        } catch {
            return false; // closed since the folder was listed
        }
    }).length;
    const reader = (await s.ask('?handler=DownloadBackup')).body!.getReader();
    assert.ok((await reader.read()).value!.length > 0);
    assert.equal(open(), 1);
    await reader.cancel();
    await until(() => open() === 0);
    // The runner reports an uncaught error of the collected body as a failure
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;
    await (async () => void (await s.ask('?handler=DownloadBackup')))();
    for (let i = 0; i < 3; i++) {
        collect();
        await sleep(50);
    }
});

test('no download: no room, a command that fails, a visitor who has left', async (t) => {
    const full = database(t, { statfs: () => ({ bavail: 1, bsize: 1024 * 1024 }) });
    const folder = folderOf(full.file);
    assert.equal(where(await full.ask('?handler=DownloadBackup')), said(`Backup failed: ${folder} has 1 MB free, 17 MB are needed`));
    const failing: Run = () => Promise.resolve({ code: 1, timedOut: false, lines: [{ event: 'refused', code: 'restore-failed', reason: 'a secret path' }] });
    const s = database(t, { run: failing });
    assert.equal(where(await s.ask('?handler=DownloadBackup')), said("Backup failed: the server's log names the reason"));
    assert.equal(where(await s.ask('?handler=DownloadBackup', { lang: 'de' })), said('Sicherung fehlgeschlagen: der Grund steht im Log des Servers'));
    assert.deepEqual(s.left(), []);
    // Its file is made new and closed to others; one that is there is never written to
    assert.equal(backupCommand(['--live', fileOf(s.file)]), 2);
    assert.equal(backupCommand(['--live', fileOf(s.file), '--to', 'relative.db']), 2);
    const gone = new AbortController();
    gone.abort();
    // While the audit history is on, its entry comes first, and there is no time left for it
    setting(full.file, 'module.audit.enabled', 'false');
    const left = await full.app.request(new Request(full.request('?handler=DownloadBackup'), { signal: gone.signal }));
    assert.equal(left.status, 400);
});

test('a data folder that cannot be written to: the message on the tab, not an error page', async (t) => {
    const s = database(t);
    writeFileSync(join(folderOf(s.file), 'backups'), 'not a folder');
    assert.equal(where(await s.ask('?handler=DownloadBackup')), said("Backup failed: the server's log names the reason"));
    assert.match(String(s.lines.findLast((l) => l['event'] === 'backup-failed')!['error']), /ENOTDIR|EEXIST/);
    const nothing = said("The restore did not work. Nothing was changed; the server's log names the reason.");
    const upload = readFileSync(backupOf(fileOf(s.file)));
    const json = await s.send(upload, { json: true });
    assert.deepEqual([json.status, await json.json()], [200, { location: nothing }]);
    assert.match(String(s.lines.findLast((l) => l['event'] === 'restore-ended')!['error']), /ENOTDIR|EEXIST/);
    // Also when the disk cannot be asked at all; the next one is not kept from its turn
    const broken = database(t, { statfs: () => {
        throw Object.assign(new Error('i/o error'), { code: 'EIO' });
    } });
    for (let n = 0; n < 2; n++) assert.equal(where(await broken.send(upload)), nothing);
    assert.equal(where(await broken.ask('?handler=DownloadBackup')), said("Backup failed: the server's log names the reason"));
});

test('a restore: the data, the new sign-in of this device, the redirect or the address for the script', async (t) => {
    const s = database(t);
    const upload = readFileSync(backupOf(fileOf(s.file), "UPDATE Users SET FirstName = 'Restored' WHERE Id = 1"));
    const mine = s.cookie(), other = s.cookie(SAM);
    const res = await s.send(upload, { headers: { Cookie: `${mine}; .AspNetCore.Cookies=old` } });
    assert.deepEqual([res.status, where(res)], [302, RESTORED]);
    assert.equal(value(fileOf(s.file), 'SELECT FirstName FROM Users WHERE Id = 1'), 'Restored');
    const cookies = res.headers.getSetCookie();
    assert.match(cookies[0]!, /^inv_session=[^;]+; path=\/; samesite=lax; httponly$/);
    assert.equal(cookies.length, 1, 'a .NET cookie is ignored');
    const token = (cookie: string): string => cookie.split(';')[0]!.split('=')[1]!;
    assert.equal(s.sessions.check(token(cookies[0]!))?.username, 'alex');
    assert.equal(s.sessions.check(token(mine)), null);
    assert.equal(s.sessions.check(token(other)), null, 'every other sign-in has ended');
    assert.deepEqual(s.left(), []);
    intact(fileOf(s.file));

    // A sign-in that stays keeps staying, and the script gets the address with the cookies
    const json = await s.send(upload, { json: true, lang: 'de', headers: { Cookie: s.cookie(undefined, true) } });
    assert.equal(json.status, 200);
    assert.deepEqual(await json.json(), { location: `/Settings?tab=database&success=${encodeURIComponent('Datenbank wiederhergestellt. Eine Sicherung der bisherigen Datenbank liegt im selben Ordner.')}` });
    assert.match(json.headers.getSetCookie()[0]!, /^inv_session=[^;]+; expires=/);
    // Neither a stamp nor a token in the log
    const log = JSON.stringify(s.lines);
    for (const secret of [token(cookies[0]!), token(mine), 'S1', String(value(fileOf(s.file), 'SELECT SecurityStamp FROM Users WHERE Id = 1'))]) assert.ok(!log.includes(`"${secret}"`));
});

test('a restore is in the audit history, by whoever sent it; one that is refused is not', async (t) => {
    const s = database(t), upload = readFileSync(backupOf(fileOf(s.file)));
    const entries = () => rows(s.file, 'SELECT e.*, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id');
    setting(s.file, 'module.audit.enabled', 'true');
    assert.notEqual(where(await s.send(Buffer.from('no database'))), RESTORED);
    assert.deepEqual(entries(), []);
    assert.equal(where(await s.send(upload, { headers: { Cookie: s.cookie() } })), RESTORED);
    assert.deepEqual(entries().map((e) => [e['Action'], e['Username'], e['UserId'], e['Origin']]), [['HistoryStarted', 'alex', 1, 'page'], ['BackupRestored', 'alex', 1, 'page']]);
    const { values } = JSON.parse(String(entries()[0]!['Data'])) as { values: Record<string, unknown> };
    assert.equal(values['version'], 'dev');
    // The note beside the database goes on with the restored history (audit/head-note.ts)
    await until(() => readNote(fileOf(s.file))?.hash === entries()[1]!['Hash']);
    assert.deepEqual(s.left(), []);
});

test('a restore begins the index of the search anew by itself', async (t) => {
    const s = database(t);
    assert.equal(where(await s.send(readFileSync(backupOf(fileOf(s.file), "UPDATE Users SET FirstName = 'Restored' WHERE Id = 1")), { headers: { Cookie: s.cookie() } })), RESTORED);
    await until(() => indexState(s.file).parts.join() === 'items');
});

test('the files of an upload that cannot be deleted: the restore is done all the same, with a warning', async (t) => {
    const s = database(t);
    const upload = readFileSync(backupOf(fileOf(s.file), "UPDATE Users SET FirstName = 'Restored' WHERE Id = 1"));
    const real = fs.rmSync, transfers = join(folderOf(s.file), 'backups', 'transfer');
    const back = (): void => {
        fs.rmSync = real;
        syncBuiltinESMExports();
    };
    t.after(back);
    fs.rmSync = (path, options) => {
        if (dirname(String(path)) === transfers) throw Object.assign(new Error('EIO: i/o error, rm'), { code: 'EIO' });
        real(path, options);
    };
    syncBuiltinESMExports();
    const res = await s.send(upload, { headers: { Cookie: s.cookie() } });
    const copy = await s.ask('?handler=DownloadBackup');
    await copy.arrayBuffer();
    back();
    assert.deepEqual([res.status, where(res)], [302, RESTORED]);
    assert.match(res.headers.getSetCookie()[0]!, /^inv_session=[^;]/);
    assert.equal(value(fileOf(s.file), 'SELECT FirstName FROM Users WHERE Id = 1'), 'Restored');
    assert.equal(copy.status, 200);
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'transfer-left').map((l) => l.level), ['warn', 'warn']);
    assert.equal(s.left().length, 2);
});

test('an account that is not in the restored data signs in again', async (t) => {
    const s = database(t);
    const upload = readFileSync(backupOf(fileOf(s.file), "UPDATE Users SET Username = 'other', CreatedAt = '2020-01-01 00:00:00' WHERE Id = 1"));
    const res = await s.send(upload, { headers: { Cookie: s.cookie() } });
    assert.equal(where(res), `/Auth/Login?success=${encodeURIComponent('The data was restored. Sign in with the password of the restored data.')}`);
    assert.ok(!res.headers.getSetCookie().some((line) => /^inv_session=[^;]+;/.test(line)));
});

test('refused before anything is read: the role, another form of the body, no file, a file that is too large, no room', async (t) => {
    let children = 0;
    const run: Run = () => {
        children++;
        return Promise.resolve({ code: 1, timedOut: false, lines: [] });
    };
    const s = database(t, { run, maxBytes: 2 * 1024 * 1024 });
    const bytes = Buffer.from('x'.repeat(100));
    for (const roles of ['Manager', 'Viewer']) assert.equal(where(await s.send(bytes, { roles })), '/Auth/Login', roles);
    // A page left open over the update sends the old form; the record posts an empty one
    assert.equal(where(await s.send(bytes, { headers: { 'Content-Type': 'multipart/form-data; boundary=x' } })), NO_FILE);
    assert.equal(where(await s.send(bytes, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })), NO_FILE);
    for (const [key, lang] of [['restore-backup-empty|admin|en', 'en'], ['restore-backup-empty|admin|de', 'de']] as const)
        assert.equal(where(await s.send(null, { lang })), (recorded('unsafe-pages-admin', key) as unknown as { location: string }).location);
    assert.equal(where(await s.send(new Uint8Array(0))), NO_FILE);
    assert.equal(where(await s.send(new Response('').body)), NO_FILE, 'without a length');
    assert.equal(where(await s.send(bytes, { length: 3 * 1024 * 1024 })), said('The file is larger than 2 MB.'));
    const large = new Response('x'.repeat(2 * 1024 * 1024 + 1)).body!;
    assert.equal(where(await s.send(large, { lang: 'de' })), said('Die Datei ist größer als 2 MB.'));
    assert.deepEqual(await (await s.send(bytes, { json: true, length: 3 * 1024 * 1024 })).json(), { location: said('The file is larger than 2 MB.') });
    assert.equal(children, 0);
    // Four times the file and 16 MB
    const full = database(t, { run, statfs: () => ({ bavail: 17, bsize: 1024 * 1024 }) });
    assert.equal(where(await full.send(Buffer.alloc(1024 * 1024))), said(`There is too little room in the data folder ${folderOf(full.file)}: 17 MB are free, 20 MB are needed. Free some space and restore again. The data in use was not changed.`));
    assert.equal(children, 0);
    assert.deepEqual([...s.left(), ...full.left()], []);
});

test('the records of the files that are refused', async (t) => {
    const s = database(t);
    const location = (key: string): string => (recorded('writes-restore', key) as unknown as { location: string }).location;
    const noDatabase = Buffer.from('This is a text and no database. '.repeat(40));
    assert.equal(where(await s.send(noDatabase)), location('restore-no-database|p-restorer|en'));
    assert.equal(where(await s.send(noDatabase, { lang: 'de' })), location('restore-no-database-de|p-restorer|de'));
    assert.equal(where(await s.send(readFileSync(backupOf(fileOf(s.file), 'DELETE FROM Users')))), location('restore-no-users|p-restorer|en'));
    assert.equal(location('restore-backup|p-restorer|en'), RESTORED);
    assert.equal(value(fileOf(s.file), 'SELECT COUNT(*) FROM Users'), 3);
});

test('an upload that is cut off, and one that fills the disk: nothing was changed, the file is gone', async (t) => {
    const s = database(t);
    const half = (error: Error | null): ReadableStream<Uint8Array> => {
        let n = 0;
        return new ReadableStream({ pull: (c) => (n++ < 3 ? c.enqueue(new Uint8Array(1000)) : error === null ? c.close() : c.error(error)) });
    };
    const cut = said('The upload was not complete. Nothing was changed.');
    assert.equal(where(await s.send(half(new Error('aborted')))), cut);
    assert.equal(where(await s.send(half(new Error('aborted')), { lang: 'de' })), said('Die Datei wurde nicht vollständig übertragen. Es wurde nichts geändert.'));
    assert.equal(where(await s.send(half(null), { length: 5000 })), cut);
    const folder = folderOf(s.file), full = (code: string) => half(Object.assign(new Error('full'), { code }));
    // The disk has room by now: no numbers that explain nothing
    for (const code of ['ENOSPC', 'EDQUOT']) assert.equal(where(await s.send(full(code), { length: 5000 })), said(`There is too little room in the data folder ${folder}. ${AGAIN}`), code);
    assert.deepEqual(s.left(), []);
    assert.ok(!existsSync(`${fileOf(s.file)}.bak`));
    // It has not: what is free now, and what the file needs, when its size is known
    let asked = 0;
    const small = database(t, { statfs: () => ({ bavail: asked++ % 2 === 0 ? 1000 : 3, bsize: 1024 * 1024 }) });
    assert.equal(where(await small.send(full('ENOSPC'), { length: 5000, lang: 'de' })), said(`Im Datenordner ${folderOf(small.file)} ist zu wenig Platz: 3 MB sind frei, 17 MB werden gebraucht. ${NOCHMAL}`));
    assert.equal(where(await small.send(full('ENOSPC'))), said(`There is too little room in the data folder ${folderOf(small.file)}. ${AGAIN}`));
    assert.match(where(await s.send(readFileSync(backupOf(fileOf(s.file)))))!, /The%20data%20was%20restored/, 'the next try works');
});

test('no room for the folder of an upload or for the note who restores: said so, nothing is left, the next try works', async (t) => {
    const s = database(t), upload = readFileSync(backupOf(fileOf(s.file)));
    const text = said(`There is too little room in the data folder ${folderOf(s.file)}. ${AGAIN}`);
    for (const [name, at] of [['mkdirSync', /transfer\/[^/]+$/], ['writeFileSync', /who\.json$/]] as const) {
        const real = fs[name] as (path: string, ...more: unknown[]) => unknown;
        const mock = t.mock.method(fs, name, (path: string, ...more: unknown[]) => {
            if (at.test(String(path))) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
            return real(path, ...more);
        });
        syncBuiltinESMExports();
        const res = await s.send(upload);
        mock.mock.restore();
        syncBuiltinESMExports();
        assert.equal(where(res), text, name);
        assert.equal(s.lines.findLast((l) => l['event'] === 'restore-ended')!['result'], 'room');
        assert.deepEqual(s.left(), []);
        assert.ok(!existsSync(`${fileOf(s.file)}.bak`));
    }
    assert.match(where(await s.send(upload))!, /The%20data%20was%20restored/);
});

test('the answer to a file that was refused on its way can be asked for, by the one who sent it', async (t) => {
    const s = database(t, { statfs: () => ({ bavail: 17, bsize: 1024 * 1024 }) });
    const ask = async (sending: string, a: Ask = {}): Promise<unknown> => (await s.ask(`?handler=RestoreAnswer&sending=${sending}`, a)).json();
    const refused = where(await s.send(Buffer.alloc(1024 * 1024), { sending: 'abcdef0123456789' }))!;
    assert.match(refused, /too%20little%20room%20in%20the%20data%20folder/);
    for (let n = 0; n < 2; n++) assert.deepEqual(await ask('abcdef0123456789'), { location: refused });
    // The one of a script too, in the language of its page
    const json = await (await s.send(Buffer.alloc(1024 * 1024), { json: true, lang: 'de', sending: 'abcdef0123456780' })).json() as { location: string };
    assert.match(json.location, /Im%20Datenordner/);
    assert.deepEqual(await ask('abcdef0123456780'), json);
    // Nobody else gets it: it names a folder of the server
    assert.deepEqual(await ask('abcdef0123456789', { user: { id: 2, username: 'other', account: '2:1' } }), { location: null });
    for (const roles of ['Manager', 'Viewer', 'Staff']) assert.ok(!(await (await s.ask('?handler=RestoreAnswer&sending=abcdef0123456789', { roles })).text()).includes('room'), roles);
    // None for another file, without a name or with one no page makes
    for (const other of ['abcdef0123456788', '', 'x'.repeat(41), 'ABCDEF0123456789']) assert.deepEqual(await ask(other), { location: null }, other);
    // The newest twenty are kept
    for (let n = 0; n < 20; n++) await s.send(Buffer.alloc(1024 * 1024), { sending: `next0000${n}` });
    assert.deepEqual([await ask('abcdef0123456789'), await ask('next00000')], [{ location: null }, { location: refused }]);
    // A restore that is done is no answer to a file on its way
    const done = database(t);
    assert.match(where(await done.send(readFileSync(backupOf(fileOf(done.file))), { sending: 'abcdef0123456789' }))!, /The%20data%20was%20restored/);
    assert.deepEqual(await (await done.ask('?handler=RestoreAnswer&sending=abcdef0123456789')).json(), { location: null });
});

test('two at once: the second is refused at once, and the next one after it is not', async (t) => {
    let go = (): void => {};
    const waiting = new Promise<void>((resolve) => (go = resolve));
    const lines: unknown[] = [];
    const real = runner((level, msg, fields) => void lines.push([level, msg, fields]));
    const s = database(t, { run: async (...a) => {
        await waiting;
        return real(...a);
    } });
    const upload = readFileSync(backupOf(fileOf(s.file)));
    const first = s.send(upload);
    await until(() => s.left().length === 1);
    const folder = join(folderOf(s.file), 'backups', 'transfer', s.left()[0]!);
    await until(() => existsSync(join(folder, 'upload.db')));
    assert.deepEqual([statSync(folder).mode & 0o777, statSync(join(folder, 'upload.db')).mode & 0o777], [0o700, 0o600]);
    assert.equal(where(await s.send(upload)), said('Another backup is being restored right now. Try again when it is done.'));
    assert.equal(where(await s.send(upload, { lang: 'de' })), said('Gerade wird schon eine Sicherung eingespielt. Bitte erneut versuchen, wenn das fertig ist.'));
    go();
    assert.match(where(await first)!, /The%20data%20was%20restored/);
    assert.match(where(await s.send(upload))!, /The%20data%20was%20restored/);
});

test('during an update from the browser no restore begins, and nothing of it is read', async (t) => {
    const s = database(t), upload = readFileSync(backupOf(fileOf(s.file))), release = take('update')!;
    try {
        assert.equal(where(await s.send(upload)), said('Another update or restore is under way. Try again when it is done.'));
        assert.equal(where(await s.send(upload, { lang: 'de' })), said('Es läuft bereits ein anderes Update oder eine Wiederherstellung. Danach erneut versuchen.'));
        assert.deepEqual(s.left(), []);
    } finally {
        release();
    }
    assert.match(where(await s.send(upload))!, /The%20data%20was%20restored/);
});

test('a visitor who leaves after the upload: the restore goes on, no sign-in is made', async (t) => {
    const gone = new AbortController();
    const real = runner(() => {});
    const s = database(t, { run: (...a) => {
        gone.abort();
        return real(...a);
    } });
    const upload = readFileSync(backupOf(fileOf(s.file), "UPDATE Users SET FirstName = 'Restored' WHERE Id = 1"));
    await s.send(upload, { signal: gone.signal, headers: { Cookie: s.cookie() } });
    assert.equal(value(fileOf(s.file), 'SELECT FirstName FROM Users WHERE Id = 1'), 'Restored');
    assert.equal(value(fileOf(s.file), 'SELECT COUNT(*) FROM Sessions WHERE EndedAt IS NULL'), 0);
    assert.equal(s.lines.findLast((l) => l['event'] === 'restore-ended')!['result'], 'restored');
});

/** Sends the head of a request with a body of 1000 bytes and `chunks` pieces of 100 of it, one every 100 ms; what came back. */
async function slowly(port: number, head: string, chunks: number): Promise<{ answer: string; ms: number }> {
    const socket = connect(port, '127.0.0.1');
    const begun = performance.now();
    let answer = '';
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
    socket.on('data', (text) => (answer += String(text))).on('error', () => {});
    socket.write(`${head}Content-Length: 1000\r\nConnection: close\r\n\r\n`);
    for (let n = 0; n < chunks && !socket.destroyed; n++) {
        socket.write('x'.repeat(100));
        await sleep(100);
    }
    await closed;
    return { answer, ms: performance.now() - begun };
}

test('a body that takes longer than the limit for a request is cut, one below it is not', async (t) => {
    const s = database(t);
    const open = async (requestTimeout: number): Promise<number> => {
        const server = serve({ fetch: s.app.fetch, hostname: '127.0.0.1', port: 0, serverOptions: { requestTimeout, connectionsCheckingInterval: 500 } });
        t.after(() => void server.close());
        await until(() => server.address() !== null);
        return (server.address() as AddressInfo).port;
    };
    const plain = s.request('?handler=RestoreBackup', { method: 'POST' });
    const head = `POST /Settings?handler=RestoreBackup HTTP/1.1\r\nHost: node\r\nContent-Type: application/octet-stream\r\n${[...plain.headers].map(([k, v]) => `${k}: ${v}\r\n`).join('')}`;
    // 1000 bytes within a second: read to the end, and refused for what they are
    const whole = await slowly(await open(120_000), head, 10);
    assert.match(whole.answer, /302[^]*not%20an%20intact%20backup/);
    // Then nothing more comes after 200 of them
    const cut = await slowly(await open(3_000), head, 2);
    assert.match(cut.answer, /^HTTP\/1\.1 408 /);
    assert.ok(cut.ms > 2_500 && cut.ms < 120_000, `${cut.ms} ms`); // Node's own limit is 300 s
    await until(() => s.left().length === 0);
    assert.deepEqual(s.left(), []);
    assert.ok(!existsSync(`${fileOf(s.file)}.bak`));
});

test('the file on its way is only as long as the data in use needs it: a change meanwhile is in the .bak', async (t) => {
    const s = database(t);
    const upload = readFileSync(backupOf(fileOf(s.file)));
    change(fileOf(s.file), "UPDATE Users SET FirstName = 'After the backup' WHERE Id = 1");
    await s.send(upload);
    assert.equal(value(`${fileOf(s.file)}.bak`, 'SELECT FirstName FROM Users WHERE Id = 1'), 'After the backup');
    assert.equal(value(fileOf(s.file), 'SELECT FirstName FROM Users WHERE Id = 1'), 'Alex');
});
