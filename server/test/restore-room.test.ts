// A restore for which there is too little room (src/restore, db/migrator.ts): each step at which the disk can get full while the
// uploaded file is prepared, by an error put in its place, as SQLite or the system gives it. Every time the answer says so and
// names the folder, the data in use stays, and the same file goes in once there is room. The checks before a step and the full
// disk of the copying are in restore-run.test.ts and restore-stop.test.ts, the upload in settings-database.test.ts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { isFull, type SpaceProbe } from '../src/db/backup.ts';
import { migrate } from '../src/db/migrator.ts';
import { problemText } from '../src/modules/settings/database.ts';
import type { Line, Ran } from '../src/restore/children.ts';
import { restoreInto, type Outcome } from '../src/restore/run.ts';
import { roomNow } from '../src/restore/transfer.ts';
import { fileOf } from './any-db.ts';
import { fileHash } from './db-helpers.ts';
import { texts } from './pages-helpers.ts';
import { intact, NO_INDEX, PLENTY, site } from './restore-helpers.ts';

const MB = 1024 * 1024;
const free = (mb: number): SpaceProbe => () => ({ bavail: mb, bsize: MB });
const said = (problem: Outcome, lang: string): string => problemText(texts.translator(lang), problem!);

/** The preparing, as the child does it, in this process; its lines as the child prints them. */
const prepare = async (args: readonly string[]): Promise<Ran> => {
    const lines: Line[] = [];
    const code = migrate(args[args.indexOf('--db') + 1]!, { mode: 'restore', statfs: free(1000), log: (_level, event, fields) => void lines.push({ event, ...fields }) });
    return { code, timedOut: false, lines };
};

/** From now on a statement like this one on a file finds the disk full, not on the schema in memory; how often it did. */
function fullAt(t: TestContext, statement: RegExp, error: object): { readonly times: () => number; readonly restore: () => void } {
    const real = DatabaseSync.prototype.prepare;
    let times = 0;
    const mock = t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
        if (!statement.test(sql) || this.location() === null) return real.call(this, sql);
        times++;
        throw Object.assign(new Error('disk I/O error'), error);
    });
    return { times: () => times, restore: () => mock.mock.restore() };
}

const SQLITE = { errcode: 13, message: 'database or disk is full' };
for (const [step, statement, error] of [
    ['the check of the file', /integrity_check/, SQLITE],
    ['bringing its tables up to date', /^CREATE INDEX "?IX_ActivityLogs_Timestamp/, SQLITE],
    ['the end of its sign-ins', /SecurityStamp/, { errcode: 4874 }],
    ['its rebuild', /^VACUUM$/, SQLITE],
] as const) test(`the disk gets full at ${step}: the page says so, nothing is changed, and the second try works`, async (t) => {
    const s = site(t);
    await s.consume();
    const upload = s.backup(NO_INDEX), old = s.oldBak();
    const disk = fullAt(t, statement, error);
    const problem = await restoreInto(fileOf(s.live), s.again(upload), { log: s.log, run: prepare, statfs: free(3) });
    disk.restore();
    assert.ok(disk.times() > 0, 'the step was reached');
    assert.equal(problem?.code, 'room');
    assert.match(said(problem, 'en'), new RegExp(`^There is too little room in the data folder ${s.folder}: 3 MB are free, 1[789] MB are needed\\. Free some space and restore again\\. The data in use was not changed\\.$`));
    assert.match(said(problem, 'de'), new RegExp(`^Im Datenordner ${s.folder} ist zu wenig Platz: 3 MB sind frei, 1[789] MB werden gebraucht\\. Speicherplatz freigeben und erneut wiederherstellen\\.`));
    assert.equal(s.quantity(), PLENTY - 1);
    assert.deepEqual([s.copies(), fileHash(s.bak)], [['inventory.db.bak'], old]);
    intact(fileOf(s.live));
    assert.equal(await s.restore(s.again(upload)), null, 'with room it goes in');
});

test('the prepared file cannot be read for lack of room: the same answer', async (t) => {
    const s = site(t);
    const disk = fullAt(t, /^SELECT Id, SecurityStamp FROM Users$/, { errcode: 4874 });
    const run = (): Promise<Ran> => Promise.resolve({ code: 0, timedOut: false, lines: [{ event: 'restore-ready' }] });
    const problem = await restoreInto(fileOf(s.live), s.backup(), { log: s.log, run, statfs: free(3) });
    disk.restore();
    assert.equal(problem?.code, 'room');
});

test('a damaged file stays a damaged file, and other errors do not become a full disk', async (t) => {
    const s = site(t);
    const disk = fullAt(t, /integrity_check/, { errcode: 11 });
    assert.deepEqual(await restoreInto(fileOf(s.live), s.backup(), { log: s.log, run: prepare }), { code: 'not-intact' });
    disk.restore();
    const other = fullAt(t, /^VACUUM$/, { errcode: 778 });
    assert.deepEqual(await restoreInto(fileOf(s.live), s.backup(), { log: s.log, run: prepare }), { code: 'wipe-failed' });
    other.restore();
    const of = (more: object): Error => Object.assign(new Error('x'), more);
    for (const full of [of({ code: 'ENOSPC' }), of({ code: 'EDQUOT' }), of({ errcode: 13 }), of({ errcode: 4874 }), new Error('database or disk is full')]) assert.ok(isFull(full));
    for (const not of [of({ code: 'EIO' }), of({ errcode: 778 }), of({}), null, undefined, 13, '']) assert.ok(!isFull(not));
});

test('the folder for temporary files is told from the data folder, and numbers that explain nothing are left out', async (t) => {
    const s = site(t);
    const says = (line: Line) => (): Promise<Ran> => Promise.resolve({ code: 1, timedOut: false, lines: [{ event: 'refused', ...line }] });
    const ask = async (line: Line): Promise<string[]> => {
        const problem = await restoreInto(fileOf(s.live), s.backup(), { log: s.log, run: says(line), statfs: free(5000) });
        return ['en', 'de'].map((lang) => said(problem, lang));
    };
    const end = { en: 'Free some space and restore again. The data in use was not changed.', de: 'Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.' };
    const room = { free: 3, need: 120 };
    assert.deepEqual(await ask({ code: 'restore-wipe-room', folder: '/var/tmp', ...room }), [
        `There is too little room in the folder for temporary files /var/tmp: 3 MB are free, 120 MB are needed. ${end.en}`,
        `Im Ordner für temporäre Dateien /var/tmp ist zu wenig Platz: 3 MB sind frei, 120 MB werden gebraucht. ${end.de}`,
    ]);
    // A folder beside it whose name begins alike
    assert.match((await ask({ code: 'restore-room', folder: `${s.folder}2`, ...room }))[0]!, /folder for temporary files/);
    // The folder of the upload is gone when the message is read: the data folder is named
    for (const code of ['restore-room', 'restore-wipe-room']) for (const folder of [s.folder, `${s.folder}/backups/transfer/x`]) assert.deepEqual(await ask({ code, folder, ...room }), [
        `There is too little room in the data folder ${s.folder}: 3 MB are free, 120 MB are needed. ${end.en}`,
        `Im Datenordner ${s.folder} ist zu wenig Platz: 3 MB sind frei, 120 MB werden gebraucht. ${end.de}`,
    ]);
    // By now there is room, as with a quota, which the free space does not show
    assert.deepEqual(await ask({ code: 'restore-full' }), [`There is too little room in the data folder ${s.folder}. ${end.en}`, `Im Datenordner ${s.folder} ist zu wenig Platz. ${end.de}`]);
    assert.ok(said({ code: 'room', room: { folder: '/tmp', free: 0, need: 0, temporary: true } }, 'en').startsWith('There is too little room in the folder for temporary files /tmp. Free'));
    assert.ok(said({ code: 'room', room: { folder: '/tmp', free: 0, need: 0, temporary: true } }, 'de').startsWith('Im Ordner für temporäre Dateien /tmp ist zu wenig Platz. Speicher'));
    // A disk that cannot even be asked
    assert.deepEqual(roomNow('/x', 5, () => { throw new Error('i/o error'); }), { folder: '/x', free: 0, need: 0 });
});
