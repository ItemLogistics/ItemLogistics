// `migrate` on PostgreSQL as a program (src/migrate-cli.ts, src/db/postgres/migrate.ts, #50): two at the same time, one that is killed in the
// middle, which database it takes, and what a server must be. What it does to a database: postgres-migrate.test.ts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { Postgres, type PostgresDb, type PostgresOptions } from '../src/db/postgres/client.ts';
import { migratePostgres, unfit, type ServerFacts } from '../src/db/postgres/migrate.ts';
import { look, type Found } from '../src/db/postgres/shape.ts';
import { tempFolder } from './db-helpers.ts';
import { companies, V2 } from './db-next-cases.ts';
import { inDatabase, inProcess, onPostgres, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, leftOver, migrateTo, valuesOf } from './postgres-migrate-cases.ts';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url)), HEAD = MIGRATIONS.at(-1)!.id;
interface Ran { readonly code: number; readonly out: string; readonly err: string; readonly events: readonly string[]; readonly reason: string }
/** `node src/main.ts migrate ...` with this environment only. The data folder is one of root's: as root, as in a job of the CI, it runs only with such a one. */
const command = (args: readonly string[], env: Record<string, string>): Promise<Ran> => new Promise((done) => {
    execFile(process.execPath, [MAIN, 'migrate', ...args], { env: { PATH: process.env['PATH'] ?? '', ITEMLOGISTICS_DATA: '/', ...env } }, (error, out, err) => {
        const lines = out.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
        done({ code: error === null ? 0 : Number(error.code), out, err, events: lines.map((line) => String(line['event'])), reason: String(lines.find((line) => line['event'] === 'refused')?.['reason']) });
    });
});

/** Another process that migrates to V2, whose second migration first runs `slow`: only in the database itself, or only in the schema that is thrown away. */
const slowly = (address: string, slow: string, thrownAway = false) => inProcess(`
    const { migratePostgres } = await import(${JSON.stringify(new URL('../src/db/postgres/migrate.ts', import.meta.url).href)});
    const { V2, companies } = await import(${JSON.stringify(new URL('./db-next-cases.ts', import.meta.url).href)});
    const server = new Postgres(placeOf(args[0]), null), events = [];
    const slow = "DO $x$ BEGIN IF current_schema() ${thrownAway ? '' : 'NOT '}LIKE 'il\\\\_shape\\\\_%' THEN PERFORM " + args[1] + "; END IF; END $x$";
    const code = migratePostgres(server, { mode: 'start', copyTo: null, migrations: [V2[0], { ...companies, postgres: [...companies.postgres, slow] }], log: (level, event, fields) => events.push([event, fields]) });
    server.close();
    return { code, events };`, [address, slow]);
/** Waits until it sleeps there. The same text is sent for the schema that is thrown away too, where it may not sleep: so its text alone says nothing. */
async function sleeps(address: string): Promise<void> {
    for (const until = Date.now() + 30_000; valuesOf(address, "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'").length === 0;) {
        if (Date.now() > until) throw new Error('it does not sleep');
        await sleep(50);
    }
}

test('two starts on an empty database at the same time: both end well, and every migration ran once', onPostgres, async (t) => {
    const address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address };
    const done = await Promise.all([command([], env), command([], env), command([], env)]);
    assert.deepEqual(done.map(({ code }) => code), [0, 0, 0], JSON.stringify(done));
    assert.deepEqual(done.map(({ events }) => events.at(-1)).sort(), ['migrated', 'up-to-date', 'up-to-date']);
    assert.deepEqual(valuesOf(address, 'SELECT "Id" FROM "SchemaMigrations"'), MIGRATIONS.map(({ id }) => id));
    assert.deepEqual(leftOver(address), []);
});

/** One run on connections that let another program do something right before the first statement that begins so. */
function interrupted(t: TestContext, address: string, begins: string, meanwhile: () => void): { readonly code: number; readonly events: readonly string[]; readonly found: Found } {
    const server = new Postgres(placeOf(address), null), events: string[] = [];
    let left = 1;
    const open = (options?: PostgresOptions): PostgresDb => {
        const db = server.open(options), own = db.own.bind(db);
        db.own = (text) => { if (text.startsWith(begins) && left-- > 0) meanwhile(); return own(text); };
        return db;
    };
    t.after(() => server.close());
    const db = open(), found = look(db);
    db.close();
    return { found, code: migratePostgres({ place: server.place, open } as unknown as Postgres, { mode: 'start', log: (_level, event) => void events.push(event) }), events };
}
test('another program migrates between two looks: the ids and the shape always belong together', onPostgres, (t) => {
    const address = testDatabase(t), { found } = interrupted(t, address, 'WITH s AS', () => assert.equal(migrateTo(address, undefined).code, 0));
    assert.deepEqual(found.applied, MIGRATIONS.map(({ id }) => id));
    assert.ok(found.shape.some(({ kind, name }) => kind === 'table' && name === 'InventoryItems'));
});
test('another program migrates after the look: this one looks again and finds nothing to do', onPostgres, (t) => {
    const address = testDatabase(t), { found, code, events } = interrupted(t, address, 'BEGIN; CREATE SCHEMA', () => assert.equal(migrateTo(address, undefined).code, 0));
    assert.deepEqual([found.applied, code, events], [[], 0, ['migrate-start', 'up-to-date']]);
});

// 15 s is the limit of an ordinary statement
test('a statement of 16 s goes through; a second start waits for it and finds nothing to do, one with less patience is refused', onPostgres, async (t) => {
    const address = frozenPostgres(t), first = slowly(address, 'pg_sleep(16)');
    await sleeps(address);
    const impatient = migrateTo(address, V2, 'start', 300);
    assert.deepEqual([impatient.code, impatient.said('refused')?.['note']], [1, 'the database was not changed']);
    assert.match(impatient.reason, /^another program holds the database: /);
    const second = migrateTo(address, V2);
    assert.deepEqual([second.code, second.events], [0, ['migrate-start', 'up-to-date']], second.reason);
    const { code, events } = JSON.parse((await first).stdout) as { code: number; events: [string, { ms: number }][] };
    assert.deepEqual([code, events.at(-1)![0]], [0, 'migrated']);
    assert.ok(events.find(([event]) => event === 'migration')![1].ms >= 16_000);
    assert.deepEqual(valuesOf(address, 'SELECT count(*) FROM "ClientNotes"'), ['1']);
});

for (const [where, thrownAway] of [['a migration', false], ['the schema that is thrown away', true]] as const)
    test(`killed in the middle of ${where}: nothing is left, and the next start does it all`, onPostgres, async (t) => {
        const address = frozenPostgres(t), before = everythingIn(address), killed = slowly(address, 'pg_sleep(90)', thrownAway), ends = assert.rejects(killed);
        await sleeps(address);
        killed.child.kill('SIGKILL');
        await ends;
        assert.deepEqual(everythingIn(address), before);
        const { code, events, reason } = migrateTo(address, V2);
        assert.deepEqual([code, events], [0, ['migrate-start', 'migration', 'migrated']], reason);
        assert.deepEqual(leftOver(address), []);
    });

test('the command: the database of the environment, a file with --db, and nothing that is for a file only', onPostgres, async (t) => {
    const address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address }, file = join(tempFolder(t), 'inventory.db');
    for (const args of [['--wipe'], ['--for-restore'], ['--check', '--wipe'], ['--start']]) {
        const { code, out, err } = await command(args, env);
        assert.deepEqual([code, out], [2, ''], args.join(' '));
        assert.match(err, /^usage: /);
    }
    assert.deepEqual(valuesOf(address, "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace"), []);
    assert.deepEqual([(await command(['--check'], env)).code, (await command([], env)).code, (await command(['--check'], env)).code], [3, 0, 0]);
    // With a file it is the file, whatever the environment names
    assert.equal((await command(['--db', file], { ITEMLOGISTICS_DATABASE: 'postgres://nobody@nowhere.invalid/x' })).code, 0);
    assert.ok(existsSync(file));
});

test('without a database, with an address that is none, and with a server that is not there', async (t) => {
    const none = await command([], {});
    assert.deepEqual([none.code, none.out], [2, '']);
    assert.match(none.err, /^usage: .*ITEMLOGISTICS_DATABASE/s);
    const wrong = await command([], { ITEMLOGISTICS_DATABASE: 'mysql://user:hidden-word@host/x' });
    assert.deepEqual([wrong.code, wrong.out], [2, '']);
    assert.match(wrong.err, /ITEMLOGISTICS_DATABASE/);
    const gone = await command([], { ITEMLOGISTICS_DATABASE: `postgres:///x?host=${tempFolder(t)}&user=nobody`, ITEMLOGISTICS_DATABASE_PASSWORD: 'hidden-word' });
    assert.deepEqual([gone.code, gone.events], [1, ['refused']]);
    assert.match(gone.reason, /^failed: ./);
    for (const { out, err } of [none, wrong, gone]) assert.doesNotMatch(out + err, /hidden-word/);
});

test('what a server must be: the version, the encoding and the rights', () => {
    const good: ServerFacts = { version: 150_000, shown: '15.0', encoding: 'UTF8', schema: 'public', user: 'shop', maySchema: true, mayTable: true };
    assert.equal(unfit(good), null);
    for (const [change, reason] of [[{ version: 140_013, shown: '14.13' }, /^this is PostgreSQL 14\.13; version 15 or later is needed$/], [{ encoding: 'LATIN1' }, /LATIN1; it must be UTF8/],
        [{ schema: null }, /shop may not create tables/], [{ mayTable: false }, /shop may not create tables/], [{ maySchema: false }, /shop may not create a schema/]] as const)
        assert.match(unfit({ ...good, ...change })!, reason);
});

test('a server from before version 14, which does not know every setting, is refused with its version', onPostgres, (t) => {
    // There is none here: this one says so, and does not know the setting either
    const address = testDatabase(t);
    psql(address, `CREATE SCHEMA old;
        CREATE FUNCTION old.current_setting(name text) RETURNS text LANGUAGE sql AS $$ SELECT CASE name WHEN 'server_version_num' THEN '130014' WHEN 'server_version' THEN '13.14' ELSE pg_catalog.current_setting(name) END $$;
        CREATE FUNCTION old.current_setting(name text, missing boolean) RETURNS text LANGUAGE sql AS $$ SELECT CASE WHEN name <> 'client_connection_check_interval' THEN pg_catalog.current_setting(name, missing) END $$;
        CREATE FUNCTION old.set_config(name text, value text, here boolean) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'unrecognized configuration parameter' USING ERRCODE = '42704'; END $$;
        ALTER DATABASE ${address.match(/\/(t_[0-9a-f]+)/)![1]} SET search_path = old, pg_catalog, public`);
    const { code, reason } = migrateTo(address, undefined);
    assert.deepEqual([code, reason], [1, 'this is PostgreSQL 13.14; version 15 or later is needed']);
});

/** An account of its own; made after the database that it will own, so that it goes after it. */
function account(t: TestContext): string {
    const name = `u_${randomBytes(6).toString('hex')}`, address = inDatabase('postgres');
    psql(address, `CREATE ROLE ${name} LOGIN`);
    t.after(() => psql(address, `DROP ROLE ${name}`));
    return name;
}
test('an account without the rights and a database with another encoding are refused, the owner is not', onPostgres, (t) => {
    const address = testDatabase(t), user = account(t), as = address.replace(/user=\w+/, `user=${user}`);
    assert.match(migrateTo(as, undefined).reason, new RegExp(`^the account ${user} may not create tables in this database: make it the owner`));
    psql(address, `GRANT CREATE ON SCHEMA public TO ${user}`);
    assert.match(migrateTo(as, undefined).reason, new RegExp(`^the account ${user} may not create a schema in this database`));
    const name = address.match(/\/(t_[0-9a-f]+)/)![1]!;
    psql(address, `ALTER DATABASE ${name} OWNER TO ${user}`);
    const made = migrateTo(as, undefined);
    assert.deepEqual([made.code, made.said('migrated')?.['to']], [0, HEAD], made.reason);
    // A table of somebody else that this account may not read
    psql(address, 'CREATE TABLE monitoring (id int)');
    for (const mode of ['check', 'start'] as const) {
        const later = migrateTo(as, [...MIGRATIONS, companies], mode);
        assert.deepEqual([later.code, later.said('extra-objects')?.['objects']], [mode === 'check' ? 3 : 0, 'table monitoring'], later.reason);
    }
    const latin = `t_${randomBytes(8).toString('hex')}`;
    psql(address, `CREATE DATABASE ${latin} TEMPLATE template0 ENCODING 'SQL_ASCII' LOCALE_PROVIDER libc LOCALE 'C'`);
    t.after(() => psql(inDatabase('postgres'), `DROP DATABASE ${latin} WITH (FORCE)`));
    assert.match(migrateTo(inDatabase(latin), undefined).reason, /^the encoding of the database is SQL_ASCII; it must be UTF8/);
});
