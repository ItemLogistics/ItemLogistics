// The later release of the container tests (tests/linux-update/next-release.mjs) still fits the code: those tests run by hand only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

test('the later release of the container tests has one migration more, and its history knows the two new columns', async (t) => {
    const tree = mkdtempSync(join(tmpdir(), 'il-next-release-'));
    t.after(() => rmSync(tree, { recursive: true, force: true }));
    for (const path of ['server/package.json', 'server/src/db', 'server/src/audit/tables.ts']) cpSync(repo(path), join(tree, path), { recursive: true });
    const run = (folder) => spawnSync(process.execPath, [repo('tests/linux-update/next-release.mjs'), folder], { cwd: repo('.'), encoding: 'utf8' });
    assert.equal(run('.').status, 2, 'never the repository itself');
    const made = run(tree);
    assert.equal(made.status, 0, made.stderr);

    const load = (path) => import(pathToFileURL(join(tree, path)).href);
    const { MIGRATIONS: now } = await import('../../server/src/db/migrations.ts');
    const { MIGRATIONS } = await load('server/src/db/migrations.ts');
    const ids = MIGRATIONS.map(({ id }) => id);
    assert.deepEqual(ids, [...now.map(({ id }) => id), 'v9999_ctest']);
    assert.deepEqual(ids.toSorted(), ids);
    const { headSchema } = await load('server/src/db/migrator.ts');
    const { TABLES } = await load('server/src/audit/tables.ts');
    const { openDb } = await load('server/src/db/sqlite.ts');
    const db = openDb(':memory:');
    t.after(() => db.close());
    const shape = headSchema(MIGRATIONS);
    for (const [table, column] of [['InventoryItems', 'CtestWeight'], ['Users', 'CtestLanguage']]) {
        db.prepare(shape.find((o) => o.type === 'table' && o.name === table).sql).run();
        const columns = db.prepare(`PRAGMA table_info("${table}")`).all().map(({ name }) => name);
        assert.equal(columns.at(-1), column);
        assert.deepEqual(Object.keys(TABLES[table].columns), columns, 'in the order of the database');
    }
    // What packages.sh turns on for next-broken/
    assert.match(readFileSync(join(tree, 'server/src/db/ctest-migration.ts'), 'utf8'), /^const STOPS = false;$/m);
});
