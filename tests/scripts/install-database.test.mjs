// install.sh and the database of the app (linux/system/install-database.sh, docs/database.md): the address and the password of --postgres in
// database.env, the question to the release whether it can work with that database, with systemd-run as a stand-in, and the
// rules of a server without internet. The rest, with a real systemd and a real PostgreSQL: tests/linux-update/postgres.sh.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addressIn } from '../../server/src/update/database.ts';
import { mode, ok, onServer, refused, setup, SH, snapshot, V1, V2 } from './install-helpers.mjs';

const ENV = 'etc/itemlogistics/database.env', DROPIN = 'etc/systemd/system/itemlogistics.service.d/database.conf';
const HERE = 'postgres:///itemlogistics?host=/run/postgresql', THERE = 'postgres://itemlogistics@192.168.20.7:5432/itemlogistics';
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
/** The server as it was before the first installation. */
const anew = (t) => { for (const path of ['opt', 'etc', 'var']) rmSync(t.at(path), { recursive: true }); rmSync(join(t.state, 'active-itemlogistics')); };
const asked = (t) => t.calls().split('\n').filter((line) => line.startsWith('systemd-run '));

onServer('--postgres on this computer: the address for root alone, the release asked as the service user, and only then the start', (t) => {
    const app = t.pkg(V1);
    const result = t.run(app, ['--no-airgap', '--postgres', HERE]);
    ok(result);
    assert.match(result.stdout, /the app can work with the database of .*database\.env/);
    const text = readFileSync(t.at(ENV), 'utf8');
    assert.match(text, /^# .*\nITEMLOGISTICS_DATABASE=postgres:\/\/\/itemlogistics\?host=\/run\/postgresql\n$/);
    assert.equal(addressIn(text), HERE, 'the updater reads the same');
    assert.deepEqual([mode(t.at(ENV)), mode(t.at(dirname(ENV)))], ['600', '755']);
    const [line, ...more] = asked(t);
    assert.deepEqual(more, []);
    assert.match(line, /--uid=itemlogistics --gid=itemlogistics -p EnvironmentFile=\S*\/etc\/itemlogistics\/database\.env .*UnsetEnvironment=NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_SYSTEM_CA NODE_DEBUG -- \S*\/releases\/1\.9\.0\/node\/node .*\/server\.mjs database check$/);
    assert.match(t.calls(), /systemd-run (.*\n)*systemctl restart itemlogistics/, 'before the first start');
    assert.equal(existsSync(t.at('var/lib/itemlogistics/inventory.db')), false);

    // Again with the same address, without the option, and a newer version: the file stays, and only its start asks the database
    t.clearCalls();
    const before = snapshot(t.root);
    ok(t.run(app, ['--postgres', HERE]));
    ok(t.run(app));
    assert.equal(snapshot(t.root), before);
    refused(t.run(app, ['--postgres', THERE]), /installed already, and --postgres is for a first install/);
    ok(t.run(t.pkg(V2)));
    assert.equal(readFileSync(t.at(ENV), 'utf8'), text);
    assert.deepEqual(asked(t), []);
});

onServer('a password comes from a file, every sign of it goes to systemd as it is, and it is in no command line', (t) => {
    const password = `"a$b%c"d'e\\f\`g #h\\`, file = join(t.work, 'password');
    writeFileSync(file, `${password}\r\nmore\n`);
    const result = t.run(t.pkg(V1), ['--no-airgap', '--postgres', THERE, '--postgres-password-file', file]);
    ok(result);
    const text = readFileSync(t.at(ENV), 'utf8'), value = /^ITEMLOGISTICS_DATABASE_PASSWORD="(.*)"$/m.exec(text)[1];
    assert.equal(value.replace(/\\([\\"$`])/g, '$1'), password);
    assert.doesNotMatch(value.replace(/\\[\\"$`]/g, ''), /[\\"$`]/, 'none of the four without a \\');
    assert.equal(addressIn(text), THERE);
    for (const said of [t.calls(), result.stdout, result.stderr]) assert.ok(!said.includes('a$b') && !said.includes('f`g'));
});

onServer('a database the app cannot work with: the file goes again, nothing is started, and another run goes on', (t) => {
    const app = t.pkg(V1);
    writeFileSync(join(t.state, 'database-says'), '{"event":"x"}\n{"event":"refused","reason":"it has no such database: \\"y\\"","db":"z"}\n');
    const bad = t.run(app, ['--no-airgap', '--postgres', HERE]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /the app was not started, as it cannot work with the database: it has no such database: \\"y\\"\.\n.*was taken away again/);
    assert.doesNotMatch(bad.stderr, /nothing was changed/);
    assert.equal(existsSync(t.at(dirname(ENV))), false);
    assert.doesNotMatch(t.calls(), /systemctl (restart|start|enable)/);
    assert.equal(existsSync(t.at('opt/itemlogistics/current')), false);
    // A file that was there before stays, for the administrator to correct
    put(t.at(ENV), `ITEMLOGISTICS_DATABASE='${THERE}'\n`);
    writeFileSync(join(t.state, 'database-says'), 'ITEMLOGISTICS_DATABASE must look like this\n');
    const kept = t.run(app, ['--no-airgap']);
    assert.match(kept.stderr, /cannot work with the database: ITEMLOGISTICS_DATABASE must look like this\.\n {2}correct .*database\.env and run this again/);
    assert.equal(readFileSync(t.at(ENV), 'utf8'), `ITEMLOGISTICS_DATABASE='${THERE}'\n`);
    rmSync(join(t.state, 'database-says'));
    ok(t.run(app, ['--no-airgap', '--postgres', THERE]));
    assert.equal(readFileSync(t.at(ENV), 'utf8'), `ITEMLOGISTICS_DATABASE='${THERE}'\n`);
});

onServer('what is wrong with the options is refused with nothing changed, and no text repeats a password', (t) => {
    const app = t.pkg(V1), before = snapshot(t.root), empty = join(t.work, 'empty'), control = join(t.work, 'control');
    writeFileSync(empty, '\n');
    writeFileSync(control, 'hun\tter2\n');
    for (const [args, why] of [
        [['--postgres'], /--postgres needs the address/], [['--postgres', ''], /--postgres needs the address/],
        [['--postgres', 'mysql://a@b/c'], /--postgres takes an address such as/], [['--postgres', 'postgres://a@b/c d'], /takes an address/],
        [['--postgres', 'postgres://a@b/c\nX=1'], /takes an address/], [['--postgres', 'postgres://a:hunter2@b/c'], /must not have the password in it/],
        [['--postgres', 'postgres://a:hun/ter2@b/c'], /must not have the password in it/],
        [['--postgres-password-file', empty], /goes with --postgres/], [['--postgres', THERE, '--postgres-password-file', empty], /has no password in its first line/],
        [['--postgres', THERE, '--postgres-password-file', join(t.work, 'none')], /has no password in its first line/],
        [['--postgres', THERE, '--postgres-password-file', control], /has a control character in it/],
    ]) {
        const result = t.run(app, ['--no-airgap', ...args]);
        refused(result, why);
        assert.doesNotMatch(result.stderr, /hun/);
        assert.equal(snapshot(t.root), before, args.join(' '));
    }
    put(t.at('var/lib/itemlogistics/inventory.db'), 'data');
    refused(t.run(app, ['--no-airgap', '--postgres', HERE]), /there is a SQLite database already, .*inventory\.db\. To keep its data/);
    rmSync(t.at('var/lib/itemlogistics/inventory.db'));
    put(t.at(ENV), 'ITEMLOGISTICS_DATABASE_COPY=off\n');
    refused(t.run(app, ['--no-airgap', '--postgres', HERE]), /database\.env is there already and says something else/);
    // One that cannot be read is not one without an address: a new SQLite file would be the wrong database
    rmSync(t.at(ENV));
    mkdirSync(t.at(ENV));
    refused(t.run(app, ['--no-airgap']), /database\.env cannot be read/);
    assert.equal(existsSync(t.at('opt')), false);
});

onServer('a SQLite file that has a second name somewhere else keeps its owner', (t) => {
    const data = t.at('var/lib/itemlogistics');
    mkdirSync(data, { recursive: true });
    for (const [other, name] of [['theirs', 'inventory.db-wal'], [null, 'inventory.db-shm']]) {
        writeFileSync(join(data, name), '');
        if (other !== null) linkSync(join(data, name), join(t.work, other));
    }
    ok(t.run(t.pkg(V1), ['--no-airgap']));
    assert.match(t.calls(), /^chown -h itemlogistics:itemlogistics \S*\/inventory\.db-shm$/m);
    assert.doesNotMatch(t.calls(), /^chown .*inventory\.db-wal/m);
});

onServer('an old SQLite file is nothing to a server whose database.env names a PostgreSQL', (t) => {
    put(t.at(ENV), `# ITEMLOGISTICS_DATABASE=no\nITEMLOGISTICS_DATABASE=${THERE}\nITEMLOGISTICS_DATABASE= "${HERE}" \n`);
    put(t.at('var/lib/itemlogistics/inventory.db'), 'no database');
    ok(t.run(t.pkg(V1), ['--lan', '192.168.10.0/24']));
    assert.equal(readFileSync(t.at('var/lib/itemlogistics/inventory.db'), 'utf8'), 'no database');
    assert.doesNotMatch(t.calls(), /chown .*inventory\.db/);
    assert.equal(asked(t).length, 1);
});

onServer('a database that the rules without internet keep from the app: refused, with the drop-in that lets it through', (t) => {
    const app = t.pkg(V1), lan = ['--lan', '192.168.10.0/24', '--postgres'], before = snapshot(t.root);
    writeFileSync(join(t.state, 'host-db.example'), '192.168.20.7    STREAM db.example\n192.168.20.7    DGRAM\n');
    writeFileSync(join(t.state, 'host-lager'), '127.0.1.1       STREAM lager\n');
    for (const address of [THERE, 'postgres://itemlogistics@db.example/itemlogistics']) {
        const result = t.run(app, [...lan, address]);
        refused(result, /keep the app from its database \(192\.168\.20\.7 ?\)/);
        assert.match(result.stderr, /printf '\[Service\]\\nIPAddressAllow=192\.168\.20\.7\\n' \| sudo tee \/etc\/systemd\/system\/itemlogistics\.service\.d\/database\.conf/);
        assert.equal(snapshot(t.root), before);
    }
    // Here, in the networks of the clients, and a name nobody knows, which the release then says
    for (const address of [HERE, 'postgres://a@127.0.0.1/b', 'postgres://a@[::1]:5433/b', 'postgres://a@192.168.10.9/b', 'postgres://a@lager/b', 'postgres://a@unknown.example/b']) {
        ok(t.run(app, [...lan, address]));
        anew(t);
    }
    put(t.at(DROPIN), '[Service]\nIPAddressAllow=192.168.20.7\n');
    ok(t.run(app, [...lan, THERE]));
    assert.match(readFileSync(t.at('etc/systemd/system/itemlogistics.service.d/airgap.conf'), 'utf8'), /^IPAddressAllow=localhost 192\.168\.10\.0\/24$/m);
    // On a server that runs it is only a word: the update goes on
    rmSync(t.at(DROPIN));
    const update = t.run(t.pkg(V2));
    ok(update);
    assert.match(update.stdout, /keep the app from its database/);
    // But not with new rules, which could cut it off
    const now = snapshot(t.root);
    refused(t.run(t.pkg(V2), ['--lan', '192.168.0.0/20']), /keep the app from its database/);
    assert.equal(snapshot(t.root), now);
});

onServer('new networks on a server that runs: those of before do not count for its database', (t) => {
    const app = t.pkg(V1);
    ok(t.run(app, ['--lan', '192.168.10.0/24 192.168.20.0/24', '--postgres', THERE]));
    const before = snapshot(t.root);
    t.clearCalls();
    refused(t.run(app, ['--lan', '192.168.10.0/24']), /keep the app from its database \(192\.168\.20\.7\)/);
    assert.equal(snapshot(t.root), before);
    assert.doesNotMatch(t.calls(), /systemctl (restart|start|stop|daemon-reload)/);
    ok(t.run(app, ['--lan', '192.168.10.0/24 192.168.20.7']));
    ok(t.run(app, ['--no-airgap']));
});

test('at a terminal the password for an address is asked for and not shown, and none for a socket', async (context) => {
    const script = spawnSync('script', ['--version'], { encoding: 'utf8' });
    if (script.error || script.status !== 0) { context.skip('no script of util-linux here to give the run a terminal'); return; }
    const t = setup(), PASSWORD = 'Password of the database account (it is not shown; Enter for none): ', HTTPS = 'Set up HTTPS with a local CA now? [y/N] ';
    const env = Object.entries(t.env).map(([k, v]) => `${k}='${v}'`).join(' ');
    // Types each answer once its question is there, so that what the terminal shows of it is seen. It ends by itself after a minute.
    const run = (address, ...answers) => new Promise((done) => {
        const child = spawn('script', ['-qec', `env ${env} ${SH} '${join(t.pkg(V1), 'system/install.sh')}' --no-airgap --postgres '${address}'`, '/dev/null'], { timeout: 60_000 });
        let said = '', seen = 0;
        child.stdout.setEncoding('utf8').on('data', (text) => {
            said += text;
            const at = answers.length === 0 ? -1 : said.indexOf(answers[0][0], seen);
            if (at < 0) return;
            seen = at + answers[0][0].length;
            child.stdin.write(`${answers.shift()[1]}\n`);
        });
        child.on('close', (status) => done({ status, said, left: answers.length }));
    });
    try {
        for (const address of [THERE, 'postgres://itemlogistics@localhost/itemlogistics', 'postgres://itemlogistics@127.0.0.1:5432/itemlogistics', 'postgres://itemlogistics@[::1]/itemlogistics']) {
            const { status, said, left } = await run(address, [PASSWORD, 'hunter2'], [HTTPS, 'nein']);
            assert.deepEqual([status, left], [0, 0], said);
            assert.ok(!said.includes('hunter2') && said.includes('nein'), 'only the password is not shown');
            assert.match(readFileSync(t.at(ENV), 'utf8'), /^ITEMLOGISTICS_DATABASE_PASSWORD="hunter2"$/m);
            anew(t);
        }
        const here = await run(HERE, [HTTPS, '']);
        assert.deepEqual([here.status, here.left], [0, 0], here.said);
        assert.ok(!here.said.includes(PASSWORD));
        anew(t);
        // None given: when the database wants one, the message says how
        writeFileSync(join(t.state, 'database-says'), 'it wants a password\n');
        const none = await run(THERE, [PASSWORD, '']);
        assert.equal(none.status, 1);
        assert.match(none.said, /it wants a password\.\r?\n.*--postgres-password-file if it needs one/);
    } finally {
        rmSync(t.work, { recursive: true, force: true });
    }
});
