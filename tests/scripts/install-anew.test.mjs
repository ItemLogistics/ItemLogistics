// What install.sh finds without an installed release (docs/install.md, "Installing anew"): what a version from before 1.0 left
// with its updater, a database that is there already, and the steps of that section. The other tests: install.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { writeLogWith } from '../../server/src/log.ts';
import { migrateCommand } from '../../server/src/migrate-cli.ts';
import { MIGRATES, ok, onServer, refused, repo, SH, snapshot, V1, withSetup } from './install-helpers.mjs';

/** A database this release made, with a row of its own, at path. */
function database(path, sql = '') {
    mkdirSync(dirname(path), { recursive: true });
    writeLogWith(() => {});
    assert.equal(migrateCommand(['--db', path]), 0);
    writeLogWith();
    const db = new DatabaseSync(path);
    db.exec(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('ctest', 'kept', '2026-01-01T00:00:00Z'); ${sql}`);
    db.close();
}
const CHANGING = /^(useradd|chown|systemctl (stop|start|restart|enable|disable|daemon-reload))/m;

onServer('what a version from before 1.0 left in the folder of the updater is refused with nothing changed', (t) => {
    const updater = 'var/lib/itemlogistics-update';
    const app = t.pkg(V1);
    for (const [path, text] of [
        ['backups/26.1222.0735-il-to-26.1223.2006-il-20261224T101500Z/backup.json', '{}'],
        ['backups/before-26.1208.1127-20261224T101500Z/inventory.db', 'x'],
        ['state/failed-versions.json', '{"format":1,"failed":[{"version":"26.1223.2006-il","result":"failed","at":"2026-12-24T10:15:00.000Z"}]}\n'],
        ['state/web-state.json', '{"format":1,"until":null,"failures":1,"blocked":["1.8.0","26.1223.2006-il"]}\n'],
        ['state/state.json', '{"format":1,"command":"apply","from":"26.1222.0735-il","to":"26.1223.2006-il"}'],
        ['status.json', JSON.stringify({ command: 'apply', result: 'updated', from: '26.1208.1127', to: '26.1222.0735-il', message: 'x' }, null, 2)],
    ]) {
        mkdirSync(dirname(t.at(`${updater}/${path}`)), { recursive: true });
        writeFileSync(t.at(`${updater}/${path}`), text);
        const before = snapshot(t.root);
        t.clearCalls();
        const named = path.startsWith('backups/') ? dirname(path) : path;
        refused(t.run(app, ['--no-airgap']), new RegExp(`itemlogistics-update/${named.replaceAll('.', '\\.')} is of a version from before 1\\.0\\.\\n {2}Install 1\\.9\\.0 anew: 'Installing anew' in docs/install\\.md at https://github\\.com/ItemLogistics/ItemLogistics has the steps`));
        assert.equal(snapshot(t.root), before, path);
        assert.doesNotMatch(t.calls(), CHANGING);
        rmSync(t.at(updater), { recursive: true });
    }
    // The authority stays by the steps, and what a release from 1.0.0 on leaves is no reason: addresses, times, its versions, and
    // the refusal of an old package that someone tried (server/src/update/verify.ts), in the log and as the last run
    const tried = 'the version "26.1223.2006-il" is not a release version';
    for (const [path, text] of [
        ['ca/ca.json', '{"note":"26.1223.2006-il"}'], ['backups/1.8.0-to-1.9.0-20261224T101500Z/backup.json', '{}'],
        ['state/run-20261224T101500Z.log', '2026-12-24T10:15:00.123Z from 1.8.0 to 1.9.0, 10.20.1000.1000 26.1223.20061 126.1223.2006\n'],
        ['state/20270101T000000Z-apply.log', `2027-01-01T00:00:00.123Z ${tried}\n`],
        ['state/failed-versions.json', '{"format":1,"failed":[{"version":"1.8.1","result":"failed","at":"2026-12-24T10:15:00.000Z"}]}\n'],
        ['status.json', JSON.stringify({ command: 'apply', result: 'refused', message: tried, log: '20270101T000000Z-apply.log' }, null, 2)],
    ]) {
        mkdirSync(dirname(t.at(`${updater}/${path}`)), { recursive: true });
        writeFileSync(t.at(`${updater}/${path}`), text);
    }
    ok(t.run(app, ['--no-airgap']));
    // With a release installed, a version of the kind holds up no repair
    writeFileSync(t.at(`${updater}/status.json`), '{"to":"26.1223.2006-il"}');
    ok(t.run(app));
});

onServer('a database without an installed release is checked in a copy: one that cannot be used is refused with nothing changed', (t) => {
    const app = t.pkg(V1);
    writeFileSync(join(app, 'node/server.mjs'), `import { appendFileSync, readdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
const folder = dirname(process.argv.at(-1));
appendFileSync(${JSON.stringify(join(t.state, 'calls'))}, \`checked \${(statSync(folder).mode & 0o777).toString(8)} \${readdirSync(folder)} \${process.argv.slice(2, 5)}\\n\`);
${MIGRATES}`);
    const data = t.at('var/lib/itemlogistics'), file = join(data, 'inventory.db');
    const good = join(t.work, 'good.db');
    database(good, 'CREATE TABLE Filler (x TEXT); INSERT INTO Filler WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400) SELECT hex(randomblob(400)) FROM n;');
    const put = (name, content) => { mkdirSync(data, { recursive: true }); writeFileSync(join(data, name), content); };
    // As a later release leaves it: a migration this one does not know
    const newer = join(t.work, 'newer.db');
    cpSync(good, newer);
    const later = new DatabaseSync(newer);
    const columns = later.prepare('PRAGMA table_info(SchemaMigrations)').all().map((c) => c.name);
    later.exec(`INSERT INTO SchemaMigrations (${columns}) SELECT ${columns.map((c) => (c === 'Id' ? "'m9999-later'" : c))} FROM SchemaMigrations LIMIT 1`);
    later.close();
    const broken = (path) => () => {
        const bytes = readFileSync(path);
        bytes.fill(0xff, bytes.length - 40 * 4096, bytes.length - 20 * 4096);
        put('inventory.db', bytes);
    };
    const cases = [
        ['a text', () => put('inventory.db', 'this is no database '.repeat(300)), /cannot be used by 1\.9\.0: .*not a database/],
        ['damaged', broken(good), /cannot be used by 1\.9\.0: ./],
        ['damaged, of a later release', broken(newer), /cannot be used by 1\.9\.0: the database is damaged: ./],
        ['of another program', () => {
            mkdirSync(data, { recursive: true });
            const db = new DatabaseSync(file);
            db.exec('CREATE TABLE Users (Id INTEGER PRIMARY KEY, Name TEXT); INSERT INTO Users (Name) VALUES (1);');
            db.close();
        }, /cannot be used by 1\.9\.0: ./],
        ['a link', () => { mkdirSync(data, { recursive: true }); symlinkSync(good, file); }, /inventory\.db is no regular file/],
        ['a link as its write-ahead log', () => { put('inventory.db', readFileSync(good)); symlinkSync(good, `${file}-wal`); }, /inventory\.db-wal is no regular file/],
    ];
    for (const [what, make, pattern] of cases) {
        make();
        const before = snapshot(t.root);
        t.clearCalls();
        const result = t.run(app, ['--no-airgap']);
        refused(result, pattern);
        assert.equal(snapshot(t.root), before, `${what}: ${result.stderr}`);
        assert.doesNotMatch(t.calls(), CHANGING, what);
        if (!what.startsWith('a link')) assert.match(t.calls(), /^checked 700 inventory\.db migrate,--check,--db$/m, what);
        rmSync(data, { recursive: true });
    }
    put('inventory.db', 'x'.repeat(9000));
    refused(t.run(app, ['--no-airgap']), /see 'Installing anew' in docs\/install\.md/);
    rmSync(data, { recursive: true });

    // Taken: an empty file, which goes, as root may have made it and the app could not write it, and a sound one of a later release, as before
    for (const [content, checked] of [['', false], [readFileSync(newer), true]]) {
        put('inventory.db', content);
        t.clearCalls();
        ok(t.run(app, ['--no-airgap']));
        assert.equal(/^checked/m.test(t.calls()), checked);
        assert.deepEqual(existsSync(file) ? readFileSync(file) : null, checked ? content : null);
        for (const path of [data, t.at('opt'), t.at('var/lib/itemlogistics-update')]) rmSync(path, { recursive: true });
        rmSync(join(t.state, 'active-itemlogistics'));
    }

    // A stop in the middle of the check takes the copy away too
    const stops = t.pkg(V1, 'b'.repeat(40));
    writeFileSync(join(stops, 'node/server.mjs'), `import { readFileSync } from 'node:fs';
const parent = (pid) => Number(/^PPid:\\t(\\d+)/m.exec(readFileSync(\`/proc/\${pid}/status\`, 'utf8'))[1]);
let installer = process.pid; // the child of this test
while (parent(installer) !== ${process.pid} && installer > 1) installer = parent(installer);
if (installer > 1) process.kill(installer, 'SIGTERM');
`);
    put('inventory.db', readFileSync(good));
    const before = snapshot(t.root);
    assert.equal(t.run(stops, ['--no-airgap']).status, 130);
    assert.equal(snapshot(t.root), before);

    // A good one: also with rows that are only in its write-ahead log, which the check has to read and leaves alone
    const open = new DatabaseSync(good);
    open.exec("PRAGMA wal_autocheckpoint = 0; UPDATE AppSettings SET Value = 'in the log' WHERE Key = 'ctest'");
    for (const end of ['', '-wal']) put(`inventory.db${end}`, readFileSync(`${good}${end}`));
    open.close();
    const [bytes, wal] = [readFileSync(file), readFileSync(`${file}-wal`)];
    t.clearCalls();
    ok(t.run(app, ['--no-airgap']));
    assert.match(t.calls(), /^checked 700 inventory\.db,inventory\.db-wal migrate,--check,--db$/m);
    assert.deepEqual([readFileSync(file), readFileSync(`${file}-wal`)], [bytes, wal]);
    // Whoever copied it there, such as root with sudo cp: the app must be able to write it
    for (const end of ['', '-wal']) assert.match(t.calls(), new RegExp(`^chown -h itemlogistics:itemlogistics \\S*/inventory\\.db${end}$`, 'm'));
    assert.deepEqual(readdirSync(t.at('var/lib')), ['itemlogistics', 'itemlogistics-update'], 'no copy is left');
    // Once a release is installed, its start checks the database
    t.clearCalls();
    ok(t.run(app));
    assert.doesNotMatch(t.calls(), /^checked/m);
});

test('the steps to install anew move the old data only, wherever they are pasted', () => withSetup((t) => {
    const section = readFileSync(repo('docs/install.md'), 'utf8').split('\n### Installing anew\n')[1].split('\n## ')[0];
    const block = /```bash\n([^]*?)```/.exec(section)[1];
    assert.match(block, /sudo mv /);
    const steps = block.replaceAll('/var/lib/', `${t.at('var/lib')}/`);
    writeFileSync(join(t.work, 'bin/sudo'), '#!/bin/sh\nexec "$@"\n');
    chmodSync(join(t.work, 'bin/sudo'), 0o755);
    // The home folder of an admin, with the backups of docs/operation.md and names like those of the updater
    const home = join(t.work, 'home');
    mkdirSync(join(home, 'backups/autobackups'), { recursive: true });
    mkdirSync(join(home, 'state'));
    writeFileSync(join(home, 'status.json'), 'own');
    const before = snapshot(home);
    const lib = (path) => t.at(`var/lib/${path}`);
    const run = () => spawnSync(SH, ['-c', steps], { cwd: home, env: t.env, encoding: 'utf8' });
    const data = () => { mkdirSync(lib('itemlogistics'), { recursive: true }); writeFileSync(lib('itemlogistics/inventory.db'), 'old'); };

    // Only the data was copied to a new computer: there is no folder of the updater
    data();
    ok(run());
    assert.equal(snapshot(home), before);
    assert.deepEqual(readdirSync(lib('itemlogistics-old')).sort(), ['data', 'update']);
    assert.deepEqual(readdirSync(lib('itemlogistics-old/update')), []);
    assert.equal(readFileSync(lib('itemlogistics-old/data/inventory.db'), 'utf8'), 'old');
    rmSync(lib('itemlogistics-old'), { recursive: true });

    data();
    for (const name of ['backups', 'state', 'ca']) mkdirSync(lib(`itemlogistics-update/${name}`), { recursive: true });
    writeFileSync(lib('itemlogistics-update/status.json'), '{}');
    ok(run());
    assert.equal(snapshot(home), before);
    assert.deepEqual(readdirSync(lib('itemlogistics-old/update')).sort(), ['backups', 'state', 'status.json']);
    assert.deepEqual(readdirSync(lib('itemlogistics-update')), ['ca'], 'the authority stays');
    assert.equal(existsSync(lib('itemlogistics')), false);
}));
