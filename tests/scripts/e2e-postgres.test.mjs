// The browser tests on PostgreSQL (#50): which are left out, which files make the job run on a pull request, and that no test opens the file of the app itself.
// How the helper of the tests works with a PostgreSQL is what every browser test there shows.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)), read = file => readFileSync(root + file, 'utf8');
const without = text => text.split('\n').filter(line => !/^\s*(\/\/|\/?\*|#)/.test(line)).join('\n');

// The files of the browser tests with lines for PostgreSQL alone, which no other job runs
const ONLY_THERE = ['db.mjs', 't-notify.mjs', 't-postgres.mjs', 't-renew-late.mjs', 't-settings.mjs'];

test('sqlite-only.txt: every line is a test of ci.sh with its reason, and only what a SQLite file alone has', () => {
    const list = /^tests=\(([\s\S]*?)^\)/m.exec(read('tests/e2e/ci.sh'))[1].split(/\s+/).filter(Boolean).map(name => name.split(':')[0]);
    assert.ok(list.length > 80 && !list.includes('t-postgres'), 't-postgres is added by DB=postgres');
    const lines = without(read('tests/e2e/sqlite-only.txt')).split('\n').filter(Boolean);
    for (const line of lines) {
        const [, name, reason] = /^(\S+) (.+)$/.exec(line) ?? [];
        assert.ok(list.includes(name), `${name} is not in ci.sh`);
        assert.ok(reason.length > 20 && /restore|backup/.test(name + reason), `${name}: ${reason}`);
    }
    assert.equal(new Set(lines).size, lines.length);
    // Whatever is named after the restore is left out
    assert.deepEqual(list.filter(name => /restore/.test(name)).sort(), lines.map(line => line.split(' ')[0]).sort());
});

test('only db.mjs opens the database of the app for a browser test, and what still names SQLite works on its file', () => {
    const MAY = ['db.mjs', 'guide-names.mjs', 't-restore-upload.mjs', 't-restore.mjs', 't-restore-signin.mjs', 't-restore-aged.mjs', 't-renew-late.mjs'];
    const files = readdirSync(`${root}tests/e2e`, { recursive: true }).filter(file => /\.(mjs|sh)$/.test(file) && !/^(\.data|node_modules)\//.test(file));
    assert.ok(files.length > 90 && files.includes('n7/common.mjs'));
    // openAppDb alone knows neither "insert or replace" nor the LIKE of SQLite on PostgreSQL
    assert.deepEqual(files.filter(file => file.endsWith('.mjs') && /app-db\.mjs/.test(without(read(`tests/e2e/${file}`)))), ['db.mjs']);
    // Only these leave a part of theirs out with PostgreSQL: the parts with a restore, and the script of that tab
    assert.deepEqual(files.filter(file => /\bPOSTGRES\b/.test(without(read(`tests/e2e/${file}`)))).sort(), ONLY_THERE);
    assert.deepEqual(files.filter(file => /node:sqlite|DatabaseSync|sqlite3|sqlite_(master|schema)|\bpragma\b/i.test(without(read(`tests/e2e/${file}`)))).sort(), MAY.sort());
});

test('the job runs on a pull request that changes a file with statements or with lines for PostgreSQL alone, and on master; no other job has its name', () => {
    const workflow = read('.forgejo/workflows/e2e-postgres.yml'), paths = [...workflow.matchAll(/^ {6}- '(.+)'$/gm)].map(([, path]) => path);
    assert.match(workflow, /^on:\n {2}push:\n {4}branches: \[master\]\n {2}pull_request:\n {4}paths:\n/m);
    assert.match(workflow, /^ {2}workflow_dispatch:$/m);
    const files = readdirSync(`${root}server/src`, { recursive: true }).filter(file => file.endsWith('.ts')).map(file => `server/src/${file}`);
    const databases = /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM) ["\w*(]|\.kind === '(postgres|sqlite)'|\bdb\.postgres\b/;
    const needed = [...files.filter(file => databases.test(without(read(file)))), ...[...ONLY_THERE, 'statements.mjs'].map(file => `tests/e2e/${file}`)];
    assert.deepEqual(needed.filter(file => !paths.some(path => matchesGlob(file, path))), []);
    // One that is gone from the code
    for (const path of paths.filter(path => !path.includes('*'))) assert.ok(read(path).length > 0, path);
    for (const name of readdirSync(`${root}.forgejo/workflows`)) assert.equal(/^ {4}name: Browser tests on PostgreSQL$/m.test(read(`.forgejo/workflows/${name}`)), name === 'e2e-postgres.yml', name);
});

test('what db.mjs changes in a statement for PostgreSQL', async () => {
    const { likeBoth, orReplace } = await import('../e2e/statements.mjs');
    assert.equal(orReplace("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,'true','2026');"),
        `INSERT into AppSettings(Key,Value,UpdatedAt) values(?,'true','2026') ON CONFLICT ("Key") DO UPDATE SET "Value" = excluded."Value", "UpdatedAt" = excluded."UpdatedAt"`);
    assert.throws(() => orReplace('INSERT OR REPLACE INTO Tags (Name) VALUES (?)'), /no key for Tags/);
    assert.equal(orReplace('update Tags set Name=?'), 'update Tags set Name=?');
    assert.equal(likeBoth("select Id from Tags t where t.Name like 'A%' and Name not like ? and lower(Name) like lower(?)"),
        "select Id from Tags t where lower(t.Name) LIKE lower('A%') and lower(Name) not LIKE lower(?) and lower(Name) like lower(?)");
});
