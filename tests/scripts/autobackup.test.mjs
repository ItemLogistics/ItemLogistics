// Tests for the nightly backup: linux/system/setup-autobackup.sh and autobackup.sh. What runs is the text of the scripts
// with its folders moved below a temporary one, with stand-ins for systemctl, getent and chown and ones for stat, tar and rm
// that pass on to the real program. So nothing here needs root, and nothing touches the backup of this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SH, repo } from './install-helpers.mjs';

const ARCHIVE = /^itemlogistics-autobackup-\d{8}-\d{6}\.tar\.gz$/;
const OLD = 'itemlogistics-autobackup-20200101-020000.tar.gz';
const real = (name) => execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
const REAL_TAR = real('tar');

const STUBS = {
    systemctl: 'echo "systemctl $*" >>"$STATE/calls"; [ ! -e "$STATE/fail-$1" ]',
    chown: `case $1 in --reference=*) exit 0 ;; esac
echo "chown $*" >>"$STATE/calls"
[ ! -e "$STATE/fail-chown" ] || { echo "chown: not permitted" >&2; exit 1; }`,
    getent: '[ "$1 $2" = "passwd ada" ] && echo "ada:x:1000:1000:Ada:$STATE/home/ada:/bin/bash"',
    // The home of ada is hers, whoever runs the tests.
    stat: `case "$*" in "-c %U "*"$STATE/home/ada") echo ada ;; *) exec '${real('stat')}' "$@" ;; esac`,
    rm: `if [ -e "$STATE/fail-rm" ]; then echo "rm: Read-only file system" >&2; exit 1; fi; exec '${real('rm')}' "$@"`,
    // $STATE/tar: "fails" leaves half an archive and an error, "garbage" writes something else and says nothing.
    tar: `case "$1 $(cat "$STATE/tar" 2>/dev/null)" in
  "czf fails") echo half >"$2"; exit 2 ;;
  "czf garbage") echo garbage >"$2" ;;
  *) exec '${REAL_TAR}' "$@" ;;
esac`,
};

/** The script with its folders below root. It never comes back with a folder of this computer left in a command. */
function moved(name, root) {
    let asked = 0;
    const text = readFileSync(repo(`linux/system/${name}`), 'utf8')
        .replace(/\/etc\/systemd\/system|\/etc\/itemlogistics|\/usr\/local\/bin|\/var\/lib\/itemlogistics|\/root\b/g, (path) => root + path)
        .replace(/\$\{?EUID\b\}?/g, () => { asked += 1; return '$TEST_EUID'; });
    assert.equal(asked, 1, `${name} asks once who runs it`);
    const commands = text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
    assert.doesNotMatch(commands.replace(new RegExp(`${root}/(?:etc|usr|var|root)\\b`, 'g'), ''), /\/(?:etc|usr|var|root|home|opt|srv|tmp)\b/);
    return text;
}

function withBackup(fn) {
    const root = mkdtempSync(join(tmpdir(), 'autobackup-'));
    try {
        const at = (path) => join(root, path);
        for (const folder of ['bin', 'system', 'home/ada', 'etc/systemd/system', 'usr/local/bin', 'root', 'var/lib/itemlogistics']) {
            mkdirSync(at(folder), { recursive: true });
        }
        for (const [name, body] of Object.entries(STUBS)) {
            writeFileSync(at(`bin/${name}`), `#!/bin/sh\n${body}\n`);
            chmodSync(at(`bin/${name}`), 0o755);
        }
        for (const name of ['setup-autobackup.sh', 'autobackup.sh']) writeFileSync(at(`system/${name}`), moved(name, root));
        const run = (path, env = {}) => {
            const { status, stdout, stderr } = spawnSync(SH, [at(path)], {
                encoding: 'utf8',
                env: { PATH: `${at('bin')}:${process.env.PATH}`, LC_ALL: 'C', STATE: root, TEST_EUID: '0', ...env },
            });
            // What it says, without the temporary folder
            return { status, stdout: stdout.replaceAll(root, ''), stderr: stderr.replaceAll(root, '') };
        };
        return fn({
            at, run,
            calls: () => (existsSync(at('calls')) ? readFileSync(at('calls'), 'utf8').replaceAll(root, '').trim().split('\n') : []),
            read: (path) => readFileSync(at(path), 'utf8').replaceAll(root, ''),
            backups: (home) => (existsSync(at(`${home}/backups/autobackups`)) ? readdirSync(at(`${home}/backups/autobackups`)).sort() : []),
        });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const SETUP = 'system/setup-autobackup.sh', WORKER = 'system/autobackup.sh';
const UNIT = 'etc/systemd/system/itemlogistics-backup.service', TIMER = 'etc/systemd/system/itemlogistics-backup.timer';

test('setup installs the worker, writes both units and starts the timer', () => withBackup((t) => {
    const { status, stdout, stderr } = t.run(SETUP, { SUDO_USER: 'ada', HOME: t.at('root') });
    assert.equal(stderr, '');
    assert.equal(status, 0);
    assert.equal(stdout, `
Nightly backup service installed.
Backups are written to: /home/ada/backups/autobackups (only the latest is kept).
Runs every night at 02:00.

Useful commands:
  systemctl list-timers itemlogistics-backup.timer   # next run time
  systemctl start itemlogistics-backup.service       # back up right now
  journalctl -u itemlogistics-backup.service         # backup logs
`);
    assert.equal(t.read('usr/local/bin/itemlogistics-autobackup'), t.read(WORKER));
    assert.equal(statSync(t.at('usr/local/bin/itemlogistics-autobackup')).mode & 0o777, 0o755);
    assert.equal(t.read(UNIT), `[Unit]
Description=ItemLogistics nightly backup
After=network.target

[Service]
Type=oneshot
Environment=BACKUP_HOME=/home/ada
ExecStart=/usr/local/bin/itemlogistics-autobackup
`);
    assert.equal(t.read(TIMER), `[Unit]
Description=Run ItemLogistics nightly backup

[Timer]
OnCalendar=*-*-* 02:00:00
Persistent=true

[Install]
WantedBy=timers.target
`);
    assert.deepEqual(t.calls(), ['systemctl daemon-reload', 'systemctl enable --now itemlogistics-backup.timer']);
    assert.deepEqual(t.backups('home/ada'), [], 'the first backup waits for the timer');
}));

test('setup once more replaces the worker and the units', () => withBackup((t) => {
    for (const path of ['usr/local/bin/itemlogistics-autobackup', UNIT, TIMER]) writeFileSync(t.at(path), 'from before\n'.repeat(400));
    assert.equal(t.run(SETUP, { SUDO_USER: 'ada', HOME: t.at('root') }).status, 0);
    assert.equal(t.read('usr/local/bin/itemlogistics-autobackup'), t.read(WORKER));
    assert.doesNotMatch(t.read(UNIT) + t.read(TIMER), /from before/);
}));

test('setup takes the home of root without a user behind sudo', () => withBackup((t) => {
    for (const [env, home] of [
        [{ HOME: '/srv/admin' }, '/srv/admin'],
        [{ SUDO_USER: '', HOME: '/srv/admin' }, '/srv/admin'],
        [{ SUDO_USER: 'root', HOME: '/srv/admin' }, '/srv/admin'],
        [{}, '/root'],
    ]) {
        const { status, stdout } = t.run(SETUP, env);
        assert.equal(status, 0);
        assert.match(stdout, new RegExp(`^Backups are written to: ${home}/backups/autobackups \\(`, 'm'));
        assert.match(t.read(UNIT), new RegExp(`^Environment=BACKUP_HOME=${home}$`, 'm'));
    }
}));

test('setup refuses without root, without the worker beside it and for a user nobody knows', () => withBackup((t) => {
    const nothing = () => {
        assert.deepEqual(t.calls(), []);
        assert.deepEqual([...readdirSync(t.at('usr/local/bin')), ...readdirSync(t.at('etc/systemd/system'))], []);
    };
    assert.deepEqual(t.run(SETUP, { TEST_EUID: '1000', HOME: '/srv/admin' }),
        { status: 1, stdout: '', stderr: 'Please run as root: sudo ./setup-autobackup.sh\n' });
    nothing();
    const unknown = t.run(SETUP, { SUDO_USER: 'nobody-here', HOME: '/srv/admin' });
    assert.notEqual(unknown.status, 0);
    assert.equal(unknown.stdout, '');
    nothing();
    rmSync(t.at(WORKER));
    assert.deepEqual(t.run(SETUP, { HOME: '/srv/admin' }),
        { status: 1, stdout: '', stderr: 'Could not find autobackup.sh next to this script.\n' });
    nothing();
}));

test('setup does not say it is done when systemd refuses the timer', () => withBackup((t) => {
    writeFileSync(t.at('fail-enable'), '');
    const { status, stdout } = t.run(SETUP, { HOME: '/srv/admin' });
    assert.notEqual(status, 0);
    assert.equal(stdout, '');
}));

/** A data folder with a database, a copy of it from before an update and a key, and an archive of an earlier night. */
function filled(t, home) {
    const data = t.at('var/lib/itemlogistics');
    mkdirSync(join(data, 'backups'));
    writeFileSync(join(data, 'backups', 'before.db'), 'a copy of the app');
    writeFileSync(join(data, 'local-api.key'), 'a key\n');
    writeFileSync(join(data, 'licence.key'), 'the key of the licence keys\n', { mode: 0o600 });
    const db = new DatabaseSync(join(data, 'inventory.db'));
    db.exec("CREATE TABLE things (name TEXT); INSERT INTO things VALUES ('drill')");
    db.close();
    mkdirSync(t.at(`${home}/backups/autobackups`), { recursive: true });
    writeFileSync(t.at(`${home}/backups/autobackups/${OLD}`), 'the archive of an earlier night');
}

test('a night: the archive holds the data, belongs to the user, and only the newest one stays', () => withBackup((t) => {
    filled(t, 'home/ada');
    writeFileSync(t.at('home/ada/backups/autobackups/notes.tar.gz'), 'not ours');
    assert.equal(t.run(SETUP, { SUDO_USER: 'ada', HOME: t.at('root') }).status, 0);
    rmSync(t.at('calls'));
    // As the service starts it: the installed worker, with the home the unit names
    const home = /^Environment=BACKUP_HOME=(.*)$/m.exec(readFileSync(t.at(UNIT), 'utf8'))[1];
    const { status, stdout } = t.run('usr/local/bin/itemlogistics-autobackup', { BACKUP_HOME: home, SUDO_USER: 'root', HOME: t.at('root') });
    assert.equal(status, 0);
    const [archive, other, ...more] = t.backups('home/ada');
    assert.match(archive, ARCHIVE);
    assert.deepEqual([other, more], ['notes.tar.gz', []], 'a file with another name is left alone');
    assert.notEqual(archive, OLD);
    assert.equal(stdout, `Nightly backup created: /home/ada/backups/autobackups/${archive}\n`);
    const file = join(home, 'backups', 'autobackups', archive);
    assert.equal(statSync(file).mode & 0o777, 0o600, 'readable by its owner only');
    assert.equal(t.calls().at(-1), 'chown -R ada /home/ada/backups', 'the owner of that home');

    mkdirSync(t.at('restored'));
    execFileSync(REAL_TAR, ['xzf', file, '-C', t.at('restored')]);
    assert.equal(t.read('restored/itemlogistics/local-api.key'), 'a key\n');
    assert.equal(t.read('restored/itemlogistics/licence.key'), 'the key of the licence keys\n', 'without it no licence key can be read');
    assert.equal(existsSync(t.at('restored/itemlogistics/backups')), false, 'the copies of the app stay out');
    const db = new DatabaseSync(t.at('restored/itemlogistics/inventory.db'));
    assert.deepEqual(db.prepare('SELECT name FROM things').all().map((row) => row.name), ['drill']);
    db.close();
}));

/** A night with this database.env: what the script says, and the names in the archive that is left. */
function nightWith(t, text) {
    mkdirSync(t.at('etc/itemlogistics'), { recursive: true });
    writeFileSync(t.at('etc/itemlogistics/database.env'), text);
    const { status, stdout, stderr } = t.run(WORKER, { BACKUP_HOME: t.at('home/ada') });
    const [archive] = t.backups('home/ada');
    const file = archive && t.at(`home/ada/backups/autobackups/${archive}`);
    const names = file ? spawnSync(REAL_TAR, ['-tzf', file], { encoding: 'utf8' }).stdout.trim().split('\n').sort() : [];
    return { status, stdout, stderr, names, file };
}
const ADDRESS = 'ITEMLOGISTICS_DATABASE=postgres://a@db.example/b\n', NOT_IN_IT = /NOT in it: it is in the PostgreSQL database that \/etc\/itemlogistics\/database\.env names/;
const placeNote = (t, place) => writeFileSync(t.at('var/lib/itemlogistics/database-place.json'), `${JSON.stringify({ place, at: '2026-12-27T10:00:00.000Z' }, null, 2)}\n`);

test('with PostgreSQL the archive has the files, not the old database, and says where the data is', () => withBackup((t) => {
    const data = 'var/lib/itemlogistics';
    for (const name of ['https.pfx', 'licence.key']) writeFileSync(t.at(`${data}/${name}`), 'key');
    for (const name of ['inventory.db', 'inventory.db-wal', 'inventory.db-shm', 'inventory.db.bak']) writeFileSync(t.at(`${data}/${name}`), 'no database');
    placeNote(t, 'PostgreSQL b on db.example:5432');
    for (const address of ['postgres://a@db.example/b', '"postgres:///a?host=/run/postgresql"']) {
        const { status, stdout, stderr, names } = nightWith(t, `# ours\nITEMLOGISTICS_DATABASE=\nITEMLOGISTICS_DATABASE=${address}\nITEMLOGISTICS_DATABASE_PASSWORD=hunter2\n`);
        assert.deepEqual([status, stderr], [0, '']);
        assert.match(stdout, NOT_IN_IT);
        assert.doesNotMatch(stdout, /db\.example|hunter2/);
        assert.deepEqual(names, ['itemlogistics/', 'itemlogistics/database-place.json', 'itemlogistics/https.pfx', 'itemlogistics/inventory.db.bak', 'itemlogistics/licence.key']);
    }
    // Without an address the file is the database, and this one is none: the backup fails
    for (const text of ['ITEMLOGISTICS_DATABASE_COPY=off\n', '#ITEMLOGISTICS_DATABASE=postgres:///a\n', 'ITEMLOGISTICS_DATABASE=postgres:///a\nITEMLOGISTICS_DATABASE=\n']) {
        const { status, stdout, stderr } = nightWith(t, text);
        assert.deepEqual([status, stdout], [1, ''], text);
        assert.match(stderr, /Could not take a snapshot of .*inventory\.db/);
    }
}));

test('an address alone does not say that the data was moved: until the move the database is in the archive', () => withBackup((t) => {
    filled(t, 'home/ada');
    const live = t.at('var/lib/itemlogistics/inventory.db');
    const change = (sql) => { const db = new DatabaseSync(live); db.exec(sql); db.close(); };
    const things = (file) => {
        rmSync(t.at('restored'), { recursive: true, force: true });
        mkdirSync(t.at('restored'));
        execFileSync(REAL_TAR, ['xzf', file, '-C', t.at('restored')]);
        const db = new DatabaseSync(t.at('restored/itemlogistics/inventory.db'));
        try { return db.prepare('SELECT name FROM things').all().map((row) => row.name); } finally { db.close(); }
    };
    // No table for the mark, no mark, a move that was stopped before it counted, each without a note and with the one of the file
    for (const sql of ['', 'CREATE TABLE NodeState (Key TEXT PRIMARY KEY, Value TEXT)', "INSERT INTO NodeState VALUES ('database.moving', '{}')"]) {
        change(sql);
        const { status, stdout, file } = nightWith(t, ADDRESS);
        assert.equal(status, 0);
        assert.match(stdout, /^inventory\.db is in it: .* nothing shows that the data was moved there/m);
        assert.doesNotMatch(stdout, NOT_IN_IT);
        assert.deepEqual(things(file), ['drill']);
        assert.equal(t.backups('home/ada').length, 1);
        placeNote(t, '/var/lib/itemlogistics/inventory.db');
    }
    // Moved, and the app not started since
    change("UPDATE NodeState SET Key = 'database.moved-to'");
    const { status, stdout, names } = nightWith(t, ADDRESS);
    assert.equal(status, 0);
    assert.match(stdout, NOT_IN_IT);
    assert.deepEqual(names, ['itemlogistics/', 'itemlogistics/database-place.json', 'itemlogistics/licence.key', 'itemlogistics/local-api.key']);
}));

test('the folder of the archives may be a link to another disk', () => withBackup((t) => {
    mkdirSync(t.at('home/ada/backups'));
    mkdirSync(t.at('srv/disk'), { recursive: true });
    symlinkSync(t.at('srv/disk'), t.at('home/ada/backups/autobackups'));
    writeFileSync(t.at(`srv/disk/${OLD}`), 'the archive of an earlier night');
    assert.equal(t.run(WORKER, { SUDO_USER: 'ada', HOME: t.at('root') }).status, 0);
    const [archive, ...more] = readdirSync(t.at('srv/disk'));
    assert.match(archive, ARCHIVE);
    assert.deepEqual([archive === OLD, more], [false, []]);
}));

test('by hand it goes to the home of the user behind sudo, else to the one of root', () => withBackup((t) => {
    writeFileSync(t.at('var/lib/itemlogistics/local-api.key'), 'a key\n');
    const own = userInfo().username;
    const made = (home) => {
        assert.equal(t.backups(home).length, 1, home);
        assert.match(t.backups(home)[0], ARCHIVE);
    };
    for (const [env, home, owner] of [
        [{ SUDO_USER: 'ada', HOME: t.at('root') }, 'home/ada', 'ada'],
        [{ SUDO_USER: 'root', HOME: t.at('srv/admin') }, 'srv/admin', own],
        [{}, 'root', own],
        [{ BACKUP_HOME: t.at('srv/new'), SUDO_USER: 'ada', HOME: t.at('root') }, 'srv/new', own],
    ]) {
        assert.equal(t.run(WORKER, env).status, 0);
        made(home);
        assert.equal(t.calls().at(-1), `chown -R ${owner} /${home}/backups`);
    }
}));

test('a backup that fails is removed, and the one of the night before stays', () => withBackup((t) => {
    filled(t, 'home/ada');
    for (const [kind, says] of [['fails', 'Nightly backup failed.'], ['garbage', 'Nightly backup archive is unreadable.']]) {
        writeFileSync(t.at('tar'), kind);
        const { status, stdout, stderr } = t.run(WORKER, { SUDO_USER: 'ada', HOME: t.at('root') });
        assert.equal(status, 1);
        assert.equal(stdout, '');
        assert.equal(stderr.trim().split('\n').at(-1), says);
        assert.deepEqual(t.backups('home/ada'), [OLD]);
        assert.equal(t.read(`home/ada/backups/autobackups/${OLD}`), 'the archive of an earlier night');
    }
}));

test('a backup that fails says so also when its file cannot be removed', () => withBackup((t) => {
    filled(t, 'home/ada');
    writeFileSync(t.at('fail-rm'), '');
    for (const [kind, says] of [['fails', 'Nightly backup failed.'], ['garbage', 'Nightly backup archive is unreadable.']]) {
        writeFileSync(t.at('tar'), kind);
        const { status, stdout, stderr } = t.run(WORKER, { SUDO_USER: 'ada', HOME: t.at('root') });
        assert.equal(status, 1);
        assert.equal(stdout, '');
        assert.ok(stderr.split('\n').includes(says), stderr);
        assert.equal(t.read(`home/ada/backups/autobackups/${OLD}`), 'the archive of an earlier night');
    }
}));

test('a backup counts also where root may not change the owner', () => withBackup((t) => {
    filled(t, 'home/ada');
    writeFileSync(t.at('fail-chown'), '');
    const { status, stdout, stderr } = t.run(WORKER, { BACKUP_HOME: t.at('home/ada'), HOME: t.at('root') });
    assert.equal(t.calls().at(-1), 'chown -R ada /home/ada/backups');
    const [archive, ...more] = t.backups('home/ada');
    assert.match(archive, ARCHIVE);
    assert.deepEqual([archive === OLD, more], [false, []]);
    assert.deepEqual({ status, stdout, stderr },
        { status: 0, stdout: `Nightly backup created: /home/ada/backups/autobackups/${archive}\n`, stderr: '' });
}));

test('the worker refuses without root and without a data folder', () => withBackup((t) => {
    assert.deepEqual(t.run(WORKER, { TEST_EUID: '1000', SUDO_USER: 'ada' }),
        { status: 1, stdout: '', stderr: 'Please run as root: sudo ./autobackup.sh\n' });
    rmSync(t.at('var/lib/itemlogistics'), { recursive: true });
    assert.deepEqual(t.run(WORKER, { SUDO_USER: 'ada', HOME: t.at('root') }), {
        status: 1, stdout: '', stderr: 'Data directory /var/lib/itemlogistics not found - is ItemLogistics installed?\n',
    });
    const unknown = t.run(WORKER, { SUDO_USER: 'nobody-here', HOME: t.at('root') });
    assert.notEqual(unknown.status, 0);
    assert.equal(existsSync(t.at('home/ada/backups')), false);
}));
