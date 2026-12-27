// The whole way on PostgreSQL (#50): `start` in an empty database, the first account, a booking, a push and a mail that arrive, 60
// dashboards at once, and which start is refused: a wrong password or address, a second server, another database than the one with the data.
// Run with tests/postgres/run.sh. While the database is away: postgres-away.test.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { connectTo } from '../src/db/open.ts';
import { HEAD_NOTE } from '../src/db/audit-head-file.ts';
import { PLACE_NOTE } from '../src/db/place-note.ts';
import { DATABASE, placeText } from '../src/db/place.ts';
import { tempFolder } from './db-helpers.ts';
import { exitWithin } from './helpers.ts';
import { ntfyOn, receiver, rows, setting, until } from './notify-helpers.ts';
import { inDatabase, onPostgres, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { errors, firstAdmin, health, onDatabase, said, untilHealth, type Server } from './postgres-start-helpers.ts';
import { smtpOn, smtpServer } from './smtp-helpers.ts';

const stopped = async (server: Server): Promise<void> => {
    server.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(server), { code: 0, signal: null }, server.stdout());
};
const placeNote = (server: Server): string => (JSON.parse(readFileSync(join(server.data, PLACE_NOTE), 'utf8')) as { place: string }).place;

test('from an empty database to the first account, a booking, a push and a mail; nothing is written into the data folder as a database', onPostgres, async (t) => {
    const address = testDatabase(t), place = placeOf(address), db = connectTo(place, null);
    t.after(() => db.close());
    const server = await onDatabase(t, address);
    await server.ready;
    assert.deepEqual(await health(server), [200, 'Healthy']);
    assert.equal(server.lines()[0]!['database'], placeText(place));
    assert.ok(!existsSync(join(server.data, PLACE_NOTE)), 'nobody has worked in it yet');

    const admin = await firstAdmin(server);
    assert.equal(placeNote(server), placeText(place), 'noted with the first account');
    assert.equal(statSync(join(server.data, PLACE_NOTE)).mode & 0o777, 0o600);
    const push = await receiver(t), smtp = await smtpServer(t);
    ntfyOn(place, push.base, { on: ['lowstock'] });
    smtpOn(place, { port: String(smtp.port) });
    setting(place, 'module.search.enabled', 'true');

    const made = await admin.post('/api/inventory/create', { name: 'Glue stick', quantity: 5, minimumQuantity: 4, itemType: 'Consumable' });
    assert.equal(made.status, 200, await made.clone().text());
    const { id } = await made.json() as { id: number };
    const used = await admin.post('/api/inventory/consume', { itemId: id, quantity: 2, notes: null });
    assert.equal(used.status, 200, await used.text());
    assert.equal(rows(place, 'SELECT Quantity FROM InventoryItems WHERE Id = ?', id)[0]!['Quantity'], 3);
    assert.match(await (await admin.get('/Inventory')).text(), /Glue stick/);
    assert.deepEqual(await (await admin.get('/api/search/items?q=glue')).json(), { ids: [id], similar: false });

    await until(() => push.got.length > 0);
    assert.match(push.got[0]!.body, /Glue stick/);
    const mail = await admin.post('/api/mail/test', { to: 'somebody@example.test' });
    assert.equal(mail.status, 200, await mail.text());
    await until(() => smtp.mails.length > 0);
    assert.equal(smtp.mails[0]!.to, 'somebody@example.test');

    // Settings > Database says where the data is, and who makes the backup
    const page = await (await admin.get('/Settings?tab=database')).text();
    assert.ok(page.includes(`PostgreSQL: ${place.database} on ${place.host}:${place.port}.`) && page.includes('The backup is made on the database server.'), 'the tab');
    assert.ok(!page.includes('DownloadBackup') && !page.includes('RestoreBackup') && !page.includes('settings-database.js'));
    assert.match((await admin.get('/Settings?handler=DownloadBackup')).headers.get('Location') ?? '', /tab=database&error=The%20backup%20is%20made%20on%20the%20database%20server/);

    const all = await Promise.all(Array.from({ length: 60 }, async () => { const res = await admin.get('/'); return [res.status, (await res.text()).includes('</html>')]; }));
    assert.deepEqual(all, Array(60).fill([200, true]), '60 dashboards at once');

    await stopped(server);
    assert.deepEqual([errors(server), existsSync(join(server.data, 'inventory.db'))], [[], false], server.stdout());
});

test('a start that only a person can put right ends with 1 and says why, and a wrong address with 2', onPostgres, async (t) => {
    const address = testDatabase(t), { host, port } = placeOf(address);
    const none = await onDatabase(t, `postgres:///nothing_there?host=${host}&port=${port}&user=postgres`);
    assert.equal((await exitWithin(none)).code, 1);
    assert.match(errors(none).join(), /^the server cannot start: PostgreSQL nothing_there on .* cannot be used: /);
    assert.deepEqual(said(none, 'database-waiting'), []);
    const wrong = await onDatabase(t, 'postgres://app:MARKER@db.example/x');
    assert.equal((await exitWithin(wrong)).code, 2);
    assert.match(errors(wrong).join(), new RegExp(`^a setting is wrong: ${DATABASE} must not have the password in it`));
    assert.ok(!(wrong.stdout() + wrong.stderr()).includes('MARKER'));
});

test('a second server is not started beside the first, and one is when the lock comes free', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const address = testDatabase(t), first = await onDatabase(t, address);
    await first.ready;
    const second = await onDatabase(t, address), third = await onDatabase(t, address);
    await until(() => [second, third].every((s) => said(s, 'database-waiting').length > 0));
    await untilHealth(second, 503);
    assert.deepEqual(await health(second), [503, 'Database unavailable']);
    const from = performance.now();
    assert.equal((await exitWithin(second)).code, 1);
    assert.match(errors(second).join(), /^the server cannot start: another ItemLogistics server uses PostgreSQL t_/);
    assert.ok(performance.now() - from > 30_000, 'it waited for a server that was cut off');
    assert.equal((await exitWithin(third)).code, 1);
    assert.equal(first.child.exitCode, null);
    const fourth = await onDatabase(t, address);
    await until(() => said(fourth, 'database-waiting').length > 0);
    first.child.kill('SIGKILL');
    await fourth.ready;
    assert.deepEqual(await health(fourth), [200, 'Healthy']);
});

test('another database than the one with the data is refused, unless it is one with an account', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const address = testDatabase(t), data = tempFolder(t), refused = async (server: Server, why: RegExp): Promise<void> => {
        assert.equal((await exitWithin(server)).code, 1, server.stdout());
        assert.match(errors(server).join(), why);
        assert.deepEqual(said(server, 'ready'), []);
    };
    // Installed with the file and then switched by hand, before anybody worked in it: no question, and the history of the new one has no gap
    const file = await onDatabase(t, '', { data });
    await file.ready;
    await stopped(file);
    const moved = await onDatabase(t, address, { data });
    await moved.ready;
    await firstAdmin(moved);
    await stopped(moved);
    assert.deepEqual(moved.lines().filter((l) => l['level'] !== 'info' && !('names' in l)).map((l) => String(l['msg']).slice(0, 68)), ['the note of the last entry of the audit history is about another dat']);
    const db = connectTo(placeOf(address), null);
    t.after(() => db.close());
    assert.deepEqual(rows(placeOf(address), "SELECT Id FROM AuditEntries WHERE Action = 'HistoryGap'"), []);

    // database.env is gone: the empty file is not taken
    const was = `the data of this server was in ${placeText(placeOf(address))} on `;
    await refused(await onDatabase(t, '', { data }), new RegExp(`^the server does not start: ${was.replace(/[.[\]]/g, '\\$&')}\\d{4}-.*: check /etc/itemlogistics/database\\.env, or put the data back; to begin anew, delete .*${PLACE_NOTE} and .*${HEAD_NOTE.replace('.', '\\.')}$`));
    // Another PostgreSQL that is empty is not taken either
    const other = testDatabase(t);
    await refused(await onDatabase(t, other, { data }), /^the server does not start: the data of this server was in PostgreSQL /);
    // With an account it is a copy that was put back
    const elsewhere = await onDatabase(t, other);
    await elsewhere.ready;
    await firstAdmin(elsewhere);
    await stopped(elsewhere);
    const copy = await onDatabase(t, other, { data });
    await copy.ready;
    await stopped(copy);
    assert.equal(placeNote(copy), placeText(placeOf(other)));

    // The database of the note was dropped and made again: empty it is refused, with tables and no account it is a backup that was put back
    const { database } = placeOf(other), postgres = inDatabase('postgres');
    psql(postgres, `DROP DATABASE ${database} WITH (FORCE)`);
    psql(postgres, `CREATE DATABASE ${database} TEMPLATE template0`);
    await refused(await onDatabase(t, other, { data }), new RegExp(`^the server does not start: the data of this server was in PostgreSQL ${database} on `));
    const tables = await onDatabase(t, other);
    await tables.ready;
    await stopped(tables);
    const restored = await onDatabase(t, other, { data });
    await restored.ready;
    await stopped(restored);

    // The data is in the file, and the address names an empty database
    const sqlite = await onDatabase(t, '');
    await sqlite.ready;
    const visitor = await firstAdmin(sqlite);
    assert.deepEqual(await Promise.all(Array.from({ length: 60 }, async () => { const res = await visitor.get('/'); await res.arrayBuffer(); return res.status; })), Array(60).fill(200), '60 dashboards at once with the file too');
    await stopped(sqlite);
    rmSync(join(sqlite.data, PLACE_NOTE));
    await refused(await onDatabase(t, testDatabase(t), { data: sqlite.data }), /^the server does not start: the data is still in .*inventory\.db: move it with sudo itemlogistics-server database move --from .*inventory\.db, or take the address out of /);
    // A note that cannot be read: a database with an account is taken, and noted anew, another is not
    writeFileSync(join(sqlite.data, PLACE_NOTE), '{');
    await refused(await onDatabase(t, testDatabase(t), { data: sqlite.data }), new RegExp(`${PLACE_NOTE} should say where the data of this server is and cannot be read`));
    const again = await onDatabase(t, '', { data: sqlite.data });
    await again.ready;
    await until(() => readFileSync(join(sqlite.data, PLACE_NOTE), 'utf8') !== '{');
    assert.equal(placeNote(again), join(sqlite.data, 'inventory.db'));
});
