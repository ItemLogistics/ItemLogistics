// Where the data is (#50): every form of the address, and that neither it nor the password comes back in an error. These need no PostgreSQL.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { inspect } from 'node:util';
import type { Db } from '../src/db/db.ts';
import { DATABASE, PASSWORD, PlaceError, placeText, readPlace, takePassword, type PostgresPlace } from '../src/db/place.ts';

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
