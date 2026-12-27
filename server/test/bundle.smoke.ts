// The bundle that ships (npm run build first), run with the same tests as the sources. It is copied into an empty
// folder in the shape of the package's app/ folder, so it must not need anything from node_modules: node/server.mjs
// with the translations in node/texts/, the page of the Public API in node/api-docs/, the time zones in node/zones.json,
// and the pages' scripts and style sheets in wwwroot/ (pages/assets.ts), those of the modules, too.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ConnectError, Postgres } from '../src/db/postgres/client.ts';
import { emptyPlace, onlySqlite, POSTGRES, serverEnv } from './any-db.ts';
import { endsFirst } from './db-helpers.ts';
import { exitWithin, freePort, start } from './helpers.ts';
import { rows } from './notify-helpers.ts';
import { NOWHERE, onPostgres, placeOf } from './postgres-helpers.ts';
import { serverTests } from './server-suite.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';
import { copyWebroot } from './web-files.ts';

const bundle = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run npm run build first`);
const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-bundle-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const node = join(folder, 'node');
mkdirSync(join(node, 'texts'), { recursive: true });
copyFileSync(bundle, join(node, 'server.mjs'));
for (const file of readdirSync(REPOSITORY_TEXTS).filter((f) => f.endsWith('.json')))
    copyFileSync(join(REPOSITORY_TEXTS, file), join(node, 'texts', file));
// Inside of tests/postgres/run.sh the tests run on PostgreSQL. Without it, in the place of postgres.mjs, one that shows that somebody read it: with SQLite nobody does
const forPostgres = join(node, 'postgres.mjs'), wasRead = join(folder, 'postgres.mjs-was-read');
if (POSTGRES) copyFileSync(fileURLToPath(new URL('../dist/postgres.mjs', import.meta.url)), forPostgres);
else writeFileSync(forPostgres, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(wasRead)}, '');`);
copyWebroot(join(folder, 'wwwroot'));
cpSync(fileURLToPath(new URL('../api-docs', import.meta.url)), join(node, 'api-docs'), { recursive: true });
copyFileSync(fileURLToPath(new URL('../data/zones.json', import.meta.url)), join(node, 'zones.json'));

serverTests(join(node, 'server.mjs'), join(node, 'texts'));

test('start: the bundle sets up an empty data folder with its own migrate, opens its port and stops', async (t) => {
    const port = await freePort(), place = emptyPlace(t);
    const running = endsFirst(t, start(join(node, 'server.mjs'), { env: {
        ...serverEnv(place), ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback',
    } }));
    assert.equal((await running.ready).port, port);
    assert.equal(rows(place, 'SELECT count(*) AS n FROM Users')[0]!['n'], 0);
    await (await fetch(`http://127.0.0.1:${port}/health`)).arrayBuffer();
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
});

test('a server with SQLite never reads the client of PostgreSQL', onlySqlite('it is about SQLite'), async (t) => {
    const port = await freePort(), running = start(join(node, 'server.mjs'), { env: {
        ITEMLOGISTICS_DATA: join(folder, 'data-2'), ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback',
    } });
    t.after(async () => {
        running.kill();
        await running.exited;
    });
    assert.equal((await running.ready).port, port);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
    // Not this server, and none of the tests above
    assert.ok(!existsSync(wasRead), 'postgres.mjs was read');
    await import(forPostgres);
    assert.ok(existsSync(wasRead), 'the sign works');
    for (const name of ['server.mjs', 'update.mjs']) assert.doesNotMatch(readFileSync(new URL(`../dist/${name}`, import.meta.url), 'utf8'), /^\/\/ node_modules\/(pg|pgpass|postgres)[-/]/m, name);
});

/** The thread of the bundle in an empty folder, for the connections of the sources; server.mjs has them from the pull request that opens one. */
function bundledThread(name: string): URL {
    const alone = join(folder, name);
    mkdirSync(alone);
    copyFileSync(fileURLToPath(new URL('../dist/postgres.mjs', import.meta.url)), join(alone, 'postgres.mjs'));
    return pathToFileURL(join(alone, 'postgres.mjs'));
}

test('the bundle for PostgreSQL needs nothing beside it, and says that nothing answers', (t) => {
    const server = new Postgres(NOWHERE, null, bundledThread('thread'));
    t.after(() => server.close());
    assert.throws(() => server.open().own('SELECT 1').get(), (error) => error instanceof ConnectError && error.code === 'ENOENT' && /nothing answers there/.test(error.message));
});

test('the bundle for PostgreSQL reads and writes', onPostgres, (t) => {
    const server = new Postgres(placeOf(process.env['TEST_POSTGRES']!), null, bundledThread('thread-2'));
    t.after(() => server.close());
    const db = server.open();
    db.own('CREATE TEMPORARY TABLE "Tags" ("Id" bigint GENERATED BY DEFAULT AS IDENTITY, "Name" text)').run();
    assert.deepEqual({ ...db.prepare('INSERT INTO Tags (Name) VALUES (?) RETURNING Id, Name').get('a') }, { Id: 1, Name: 'a' });
});
