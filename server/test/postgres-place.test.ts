// Where the data is (#50): every form of the address, that neither it nor the password comes back in an error, and which database the start
// takes after the note of where the data was (db/place-note.ts). Only the last test needs PostgreSQL.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { inspect } from 'node:util';
import { readNote, saveNote } from '../src/db/audit-head-file.ts';
import { withImmediate, type Db } from '../src/db/db.ts';
import { dropMark, markMove, readMove, type Mark } from '../src/db/moved.ts';
import { openDb } from '../src/db/open.ts';
import { PLACE_NOTE, refusedPlace, savePlaceNote, settleMove } from '../src/db/place-note.ts';
import { DATABASE, PASSWORD, PlaceError, placeText, readPlace, takePassword, type Place, type PostgresPlace } from '../src/db/place.ts';
import { currentDb, tempFolder } from './db-helpers.ts';
import { sql } from './notify-helpers.ts';
import { onPostgres, ourDatabase } from './postgres-helpers.ts';

const of = (address: string | undefined): ReturnType<typeof readPlace> => readPlace({ [DATABASE]: address }, '/data/inventory.db');

test('without an address the data is in the SQLite file', () => {
    for (const none of [undefined, '', '  ']) assert.deepEqual(of(none), { kind: 'sqlite', file: '/data/inventory.db' });
    assert.equal(placeText(of(undefined)), '/data/inventory.db');
});

test('every form of an address', () => {
    const own = userInfo().username;
    const forms: readonly (readonly [address: string, place: Omit<PostgresPlace, 'kind'>, text: string])[] = [
        ['postgres://app@db.example:5433/stock', { host: 'db.example', port: 5433, database: 'stock', user: 'app', tls: 'verify' }, 'PostgreSQL stock on db.example:5433'],
        [' postgresql://app@db_1/stock?tls=require ', { host: 'db_1', port: 5432, database: 'stock', user: 'app', tls: 'require' }, 'PostgreSQL stock on db_1:5432'],
        ['postgres://db.example/stock?tls=off', { host: 'db.example', port: 5432, database: 'stock', user: own, tls: 'off' }, 'PostgreSQL stock on db.example:5432'],
        ['postgres://app@localhost/stock', { host: 'localhost', port: 5432, database: 'stock', user: 'app', tls: 'off' }, 'PostgreSQL stock on localhost:5432'],
        ['postgres://app@127.0.0.1/stock?tls=verify', { host: '127.0.0.1', port: 5432, database: 'stock', user: 'app', tls: 'verify' }, 'PostgreSQL stock on 127.0.0.1:5432'],
        ['postgres://app@192.168.1.9/stock', { host: '192.168.1.9', port: 5432, database: 'stock', user: 'app', tls: 'verify' }, 'PostgreSQL stock on 192.168.1.9:5432'],
        ['postgres://app@[fd00::9]:5433/stock', { host: 'fd00::9', port: 5433, database: 'stock', user: 'app', tls: 'verify' }, 'PostgreSQL stock on [fd00::9]:5433'],
        ['postgres://app@[::1]/stock', { host: '::1', port: 5432, database: 'stock', user: 'app', tls: 'off' }, 'PostgreSQL stock on [::1]:5432'],
        ['postgres:///stock?host=/run/postgresql', { host: '/run/postgresql', port: 5432, database: 'stock', user: own, tls: 'off' }, 'PostgreSQL stock on /run/postgresql:5432'],
        ['postgres:///stock?host=/run/postgresql&port=5433&user=app&tls=off', { host: '/run/postgresql', port: 5433, database: 'stock', user: 'app', tls: 'off' }, 'PostgreSQL stock on /run/postgresql:5433'],
        ['postgres://a%40b@db.example/my%20stock', { host: 'db.example', port: 5432, database: 'my stock', user: 'a@b', tls: 'verify' }, 'PostgreSQL my stock on db.example:5432'],
        ['postgres://app@db.example/a%40b', { host: 'db.example', port: 5432, database: 'a@b', user: 'app', tls: 'verify' }, 'PostgreSQL a@b on db.example:5432'],
    ];
    for (const [address, place, text] of forms) {
        const found = of(address);
        assert.deepEqual(found, { kind: 'postgres', ...place }, address);
        assert.equal(placeText(found), text);
    }
});

test('a wrong address is refused with the name of the setting and nothing that is in it', () => {
    const wrong: readonly (readonly [string, RegExp])[] = [
        ['postgres://app:MARKER@db.example/stock', /must not have the password in it: put it into ITEMLOGISTICS_DATABASE_PASSWORD/], ['postgres://db.example/stock?password=MARKER', /must not have the password in it/], ['postgres://app:12/MARKER@db.example', /must not have the password in it/], ['postgres://app:12/MARKER@db.example?tls=off', /must not have the password in it/],
        ['postgres://app:12?MARKER@db.example/stock', /behind the \?/], ['postgres://app:12#MARKER@db.example/stock', /a # in it/],
        ['postgres://app:MARKER@db.example:x/stock', /must look like/], ['MARKER', /must look like/], ['mysql://MARKER@db.example/stock', /must look like/], ['postgres:/MARKER', /must look like/], ['postgres://MARKER', /must look like/], ['postgres://app@db.example/MARKER/more', /must look like/],
        ['postgres:///MARKER', /must look like/], ['postgres:///MARKER?host=run/postgresql', /must look like/], ['postgres:///MARKER?host=-db', /must look like/], ['postgres://MARKER@-db.example/stock', /must look like/], ['postgres://%ZZ:MARKER@db.example/stock', /password in it|must look like/], ['postgres://%ZZMARKER@db.example/stock', /must look like/],
        ['postgres://app@db.example/MARKER%00', /must look like/], ['postgres://app@db.example/stock?sslmode=MARKER', /behind the \?/], ['postgres://app@db.example/stock?tls=', /behind the \?/], ['postgres://app@db.example/stock?tls=off&tls=MARKER', /behind the \?/], ['postgres://app@db.example/stock?tls=MARKER', /off, require or verify/],
        ['postgres://app@db.example/stock#MARKER', /a # in it/], ['postgres://app@db.example/stock?host=/MARKER', /names the computer/], ['postgres://app@db.example/stock?user=MARKER', /names the computer/], ['postgres:///stock?host=/MARKER&port=0', /between 1 and 65535/], ['postgres:///stock?host=/MARKER&port=70000', /between 1 and 65535/], ['postgres:///stock?host=/MARKER&port=1e3', /between 1 and 65535/],
        ['postgres:///stock?host=/MARKER&tls=require', /socket of this computer/],
    ];
    for (const [address, why] of wrong) assert.throws(() => of(address), (error: Error) => {
        assert.ok(error instanceof PlaceError, address);
        assert.match(error.message, why, address);
        assert.ok(error.message.startsWith(DATABASE), address);
        assert.ok(!inspect(error, { depth: 9, showHidden: true }).split('\n').filter((line) => !line.includes(' at ')).join('\n').includes('MARKER'), address);
        return true;
    });
});

test('the password is taken out of the environment', () => {
    const env: Record<string, string | undefined> = { [PASSWORD]: ' with spaces ', OTHER: 'stays' };
    assert.equal(takePassword(env), ' with spaces ');
    assert.deepEqual(env, { OTHER: 'stays' });
    for (const none of [{}, { [PASSWORD]: '' }]) { assert.equal(takePassword(none), null); assert.deepEqual(none, {}); }
});

test('only the thread loads the package pg, and a connection to a SQLite file is a Db', () => {
    const from = new URL('../src/', import.meta.url).pathname;
    const users = readdirSync(from, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
        .filter((f) => /(from|import|require)\s*\(?\s*['"](pg|pg-[a-z-]+|pgpass|postgres-[a-z]+)(\/[^'"]*)?['"]/.test(readFileSync(from + f, 'utf8')));
    assert.deepEqual(users, ['postgres/worker.ts']);
    // The compiler is what checks this: the interface asks for nothing DatabaseSync does not have
    const db: Db = new DatabaseSync(':memory:');
    assert.deepEqual({ ...db.prepare('SELECT ? AS a, :b AS b').get({ b: 2 }, 1) }, { a: 1, b: 2 });
    assert.equal(db.isTransaction, false);
    assert.equal(db.location(), null);
    db.close();
});

/** Data folders with a note and a file, each as a case says. */
function noted(t: TestContext): (file: 'missing' | 'nothing' | 'tables' | 'account' | 'damaged', note?: Place | 'same' | 'broken') => { place: Place; file: string; dataDir: string } {
    return (content, note) => {
        const dataDir = tempFolder(t), file = join(dataDir, 'inventory.db'), place: Place = { kind: 'sqlite', file };
        if (content === 'nothing') new DatabaseSync(file).exec('CREATE TABLE "Other" ("Id" INTEGER)');
        if (content === 'damaged') writeFileSync(file, 'no database at all, and long enough to be looked at '.repeat(100));
        if (content === 'tables' || content === 'account') currentDb(file, false);
        if (content === 'account') sql(file, ACCOUNT);
        if (note === 'broken') writeFileSync(join(dataDir, PLACE_NOTE), '{');
        else if (note !== undefined) savePlaceNote(dataDir, note === 'same' ? place : note, new Date('2026-12-27T10:00:00Z'));
        return { place, file, dataDir };
    };
}
const ACCOUNT = "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES ('first', 'x', 0, 1, '2026-01-01 00:00:00')";
const ELSEWHERE = of('postgres://app@db.example/stock');

test('the start with a file: the one of the note only when it is there and has tables, another one only with an account', (t) => {
    const at = noted(t), why = (...args: Parameters<typeof at>): string | null => { const { place, file, dataDir } = at(...args); return refusedPlace(place, file, dataDir); };
    for (const content of ['missing', 'nothing', 'tables', 'account'] as const) assert.equal(why(content), null, `no note, ${content}`);
    for (const content of ['tables', 'account'] as const) assert.equal(why(content, 'same'), null, `the same, ${content}`);
    assert.equal(why('damaged', 'same'), null, 'migrate says what is wrong with it');
    for (const content of ['missing', 'nothing'] as const) assert.match(why(content, 'same')!, /^the data of this server was in .*inventory\.db on 2026-12-27T10:00:00\.000Z: check /, `the same, ${content}`);
    for (const content of ['missing', 'nothing', 'tables'] as const) {
        assert.match(why(content, ELSEWHERE)!, /^the data of this server was in PostgreSQL stock on db\.example:5432 on /, `another, ${content}`);
        assert.match(why(content, 'broken')!, /cannot be read, and .* has no account/, `a note nobody can read, ${content}`);
    }
    for (const note of [ELSEWHERE, 'broken'] as const) assert.equal(why('account', note), null, 'an account');
});

test('the start with PostgreSQL: tables are enough only for the one of the note, and without a note the file must have no account', onPostgres, (t) => {
    const { place } = ourDatabase(t), at = noted(t);
    const why = (...args: Parameters<typeof at>): string | null => { const { file, dataDir } = at(...args); return refusedPlace(place, file, dataDir); };
    assert.deepEqual([why('missing', place), why('account', place), why('missing'), why('tables')], [null, null, null, null], 'tables without an account');
    assert.match(why('account')!, /^the data is still in .*inventory\.db: move it with sudo itemlogistics-server database move --from .*inventory\.db, or take the address out of \/etc\/itemlogistics\/database\.env to go on with the file$/);
    assert.match(why('account', 'same')!, /^the data is still in .*inventory\.db: move it with /);
    assert.match(why('tables', 'same')!, /^the data of this server was in .*inventory\.db on /);
    assert.match(why('missing', ELSEWHERE)!, /^the data of this server was in PostgreSQL stock on /);
    assert.match(why('missing', 'broken')!, /cannot be read/);
    sql(place, ACCOUNT);
    assert.deepEqual([why('account'), why('account', 'same'), why('missing', ELSEWHERE), why('missing', 'broken')], [null, null, null, null], 'with an account');
});

test('the start after a move: the marks of both databases say which of them has the data', onPostgres, (t) => {
    const { place } = ourDatabase(t), at = noted(t), text = placeText(place);
    const onIt = <T>(where: Place, work: (db: Db) => T): T => { const db = openDb(where); try { return withImmediate(db, () => work(db)); } finally { db.close(); } };
    const mark = (where: Place, name: Mark, id: string, other: string): void => onIt(where, (db) => markMove(db, name, { id, place: other, at: '2026-12-27T10:00:00Z' }));
    const marked = (content: 'tables' | 'account', name?: Mark, id = 'one', note?: 'same'): { file: string; sqlite: Place; start: (where: Place) => [string | null, string | null]; has: (name: Mark) => string | undefined } => {
        const { file, place: sqlite, dataDir } = at(content, note);
        if (name !== undefined) mark(sqlite, name, id, text);
        return { file, sqlite, start: (where) => [settleMove(where, file), refusedPlace(where, file, dataDir)], has: (what) => onIt(sqlite, (db) => readMove(db, what)?.id) };
    };

    // PostgreSQL does not have the data (yet)
    const early = marked('account', 'moving');
    assert.match(early.start(place)[1]!, /^the data is still in /);
    assert.equal(early.has('moving'), 'one', 'nobody knows yet');
    const [settled, refused] = early.start(early.sqlite);
    assert.match(settled!, /^the move of .*inventory\.db to PostgreSQL .* was stopped, so the server goes on with the file$/);
    assert.deepEqual([refused, early.has('moving'), early.start(early.sqlite)], [null, undefined, [null, null]]);
    const elsewhere = marked('account', 'to');
    assert.match(elsewhere.start(place)[1]!, /^the data was moved to PostgreSQL .* on 2026-12-27T10:00:00Z, and PostgreSQL .* does not have it: check /);
    assert.match(elsewhere.start(elsewhere.sqlite)[1]!, /^the data was moved to PostgreSQL .* on 2026-12-27T10:00:00Z: the address is missing in \/etc\/itemlogistics\/database\.env; to work with this old file again, run sudo itemlogistics-server database use --db /);

    // PostgreSQL has it, also without an account, and whatever the note says
    mark(place, 'from', 'one', '/old/inventory.db');
    const last = marked('account', 'moving', 'one', 'same'), [ended, none] = last.start(place);
    assert.match(ended!, /was stopped after everything was saved, and is done now$/);
    assert.deepEqual([none, last.has('moving'), last.has('to'), last.start(place)], [null, undefined, 'one', [null, null]]);
    // The command was stopped before the note of the history went along, or could not know the data folder: the start does it. One of another file stays
    const noteAbout = (file: string, about: string): string | undefined => {
        saveNote(join(dirname(file), about), { startHash: null, id: 5, hash: 'a'.repeat(64), at: 'then' });
        last.start(place);
        return readNote(place, dirname(file))?.place;
    };
    assert.deepEqual([noteAbout(last.file, 'inventory.db'), noteAbout(last.file, 'copy.db'), noteAbout(elsewhere.file, 'inventory.db')], [text, undefined, undefined]);
    assert.notEqual(last.start(last.sqlite)[1], null);
    for (const other of [marked('account'), marked('account', 'moving', 'two')]) assert.match(other.start(place)[1]!, /^PostgreSQL .* has the data of \/old\/inventory\.db from 2026-12-27T10:00:00Z, and .*inventory\.db was used after that: to go on with the file, /);
    assert.match(marked('account', 'to', 'two').start(place)[1]!, /does not have it: check /);
    assert.deepEqual(marked('tables').start(place), [null, null]);
    const taken = (content: 'missing' | 'nothing' | 'damaged'): void => { const { file, dataDir } = at(content); assert.deepEqual([settleMove(place, file), refusedPlace(place, file, dataDir)], [null, null], content); };
    for (const content of ['missing', 'nothing'] as const) taken(content);
    // A mark nobody can read fits no other
    const odd = marked('account', 'to');
    onIt(odd.sqlite, (db) => db.prepare("UPDATE NodeState SET Value = 'x' WHERE Key = 'database.moved-to'").run());
    assert.match(odd.start(odd.sqlite)[1]!, /^the data was moved to another database on a day that cannot be read: /);
    assert.match(odd.start(place)[1]!, /does not have it/);
    // A backup was put into PostgreSQL after the move: its mark is gone, and it has an account
    sql(place, ACCOUNT);
    taken('damaged');
    onIt(place, (db) => dropMark(db, 'from'));
    assert.deepEqual(marked('account', 'to').start(place), [null, null]);
});
