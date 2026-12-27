// Whether updates can be installed here (hosting/updater.ts, #103): each state in a folder that stands for the server's "/", who
// may ask over which connection, the one lock (hosting/busy.ts), and the bundle that ships: which signing keys it trusts, and that
// only a build with test keys reads IL_ROOT.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { busyWith, take } from '../src/hosting/busy.ts';
import { secureEnough, updaterRoot, updaterState } from '../src/hosting/updater.ts';
import { isLoopback } from '../src/lib/loopback.ts';
import { sessionCookie } from '../src/signin/cookies.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { slotEntries } from '../src/update/keys.ts';
import { layout } from '../src/update/paths.ts';
import { TRUSTED_KEYS } from '../src/update/trusted-keys.ts';
import { requestText } from '../src/update/web-files.ts';
import { serverEnv } from './any-db.ts';
import { endsFirst, tempFolder } from './db-helpers.ts';
import { exitWithin, freePort, start } from './helpers.ts';
import { ALEX, signinDb } from './signin-helpers.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';
import { newKey } from './update-helpers.ts';
import { copyWebroot } from './web-files.ts';

const OLD = '1.9.0', NEW = '1.10.0';
const asRoot = process.getuid?.() === 0;

/** A server where everything is there: the app runs NEW, whose updater is in use. */
function server(t: TestContext) {
    const root = tempFolder(t), l = layout(root), at = (path: string): string => join(root, path);
    const file = (path: string, text = ''): void => {
        mkdirSync(dirname(at(path)), { recursive: true });
        writeFileSync(at(path), text);
    };
    for (const version of [OLD, NEW]) file(`opt/itemlogistics/releases/${version}/node/server.mjs`);
    file(`opt/itemlogistics/releases/${NEW}/system/web-requests`, 'update\n');
    symlinkSync(`releases/${NEW}`, l.updater);
    for (const unit of ['path', 'service']) file(`etc/systemd/system/itemlogistics-update.${unit}`);
    mkdirSync(l.inbox, { recursive: true });
    const entry = join(l.release(NEW), 'node', 'server.mjs');
    return { root, l, at, file, entry, state: (version = NEW, from = entry) => updaterState({ version, entry: from }, root) };
}

test('everything there: ready; without a package: dev, wherever it runs', (t) => {
    const s = server(t);
    assert.equal(s.state(), 'ready');
    assert.equal(s.state('dev'), 'dev');
    // The kinds of the updater in use, one a line; those of later versions change nothing
    s.file(`opt/itemlogistics/releases/${NEW}/system/web-requests`, 'cert\n update \r\n');
    assert.equal(s.state(), 'ready');
});

test('a certificate has a word of its own in the list of the updater', (t) => {
    const s = server(t), of = (kind: 'update' | 'cert') => updaterState({ version: NEW, entry: s.entry }, s.root, kind);
    const list = (text: string): void => s.file(`opt/itemlogistics/releases/${NEW}/system/web-requests`, text);
    assert.deepEqual([of('update'), of('cert')], ['ready', 'terminal'], 'an updater of an older version');
    list('update\ncert\n');
    assert.deepEqual([of('update'), of('cert')], ['ready', 'ready']);
    for (const text of ['update\ncertificate\n', 'update cert\n', 'CERT\n']) {
        list(text);
        assert.equal(of('cert'), 'terminal', text);
    }
});

test('none: a server that runs from another folder, or without the link of the updater', (t) => {
    const s = server(t);
    for (const from of ['/srv/app/node/server.mjs', `${s.l.releases}-old/${NEW}/node/server.mjs`, join(s.l.opt, 'server.mjs')]) assert.equal(s.state(NEW, from), 'none', from);
    unlinkSync(s.l.updater);
    assert.equal(s.state(), 'none');
    mkdirSync(s.l.updater);
    assert.equal(s.state(), 'none', 'a folder is not the link');
    assert.equal(updaterState({ version: NEW, entry: s.entry }, join(s.root, 'nothing')), 'none');
});

test('the way to the releases may be a link: Node names the server file by its real place', (t) => {
    const s = server(t);
    renameSync(s.l.opt, s.at('disk'));
    symlinkSync(s.at('disk'), s.l.opt);
    assert.equal(s.state(NEW, s.at(`disk/releases/${NEW}/node/server.mjs`)), 'ready');
});

test('terminal: an updater that takes no such request, or switched off by root', (t) => {
    const s = server(t), kinds = `opt/itemlogistics/releases/${NEW}/system/web-requests`;
    for (const text of ['', 'cert\n', 'updates\n', '# update\n']) {
        s.file(kinds, text);
        assert.equal(s.state(), 'terminal', JSON.stringify(text));
    }
    s.file(kinds, 'update\n');
    s.file('var/lib/itemlogistics-update/web-off');
    assert.equal(s.state(), 'terminal');
    // Off counts before what a restart would bring
    rmSync(s.l.inbox, { recursive: true });
    assert.equal(s.state(), 'terminal');
    unlinkSync(s.l.webOffFile);
    assert.equal(s.state(), 'restart');
    // The updater of the release before, which has no list: after a rollback, or as the new one failed its self test
    unlinkSync(s.l.updater);
    symlinkSync(`releases/${OLD}`, s.l.updater);
    assert.equal(s.state(), 'terminal');
});

test('restart: a unit or the inbox is missing, or the inbox is not for the app; what a person made instead stays: terminal', (t) => {
    for (const path of ['etc/systemd/system/itemlogistics-update.path', 'etc/systemd/system/itemlogistics-update.service', 'var/lib/itemlogistics-update/inbox']) {
        const s = server(t);
        rmSync(s.at(path), { recursive: true });
        assert.equal(s.state(), 'restart', path);
        symlinkSync('/dev/null', s.at(path));
        assert.equal(s.state(), 'terminal', `${path} is a link`);
    }
    const s = server(t);
    if (!asRoot) {
        chmodSync(s.l.inbox, 0o555);
        assert.equal(s.state(), 'restart');
        chmodSync(s.l.inbox, 0o755);
    }
    assert.equal(s.state(), 'ready');
});

test('what cannot be read is no error of a page: terminal', (t) => {
    const s = server(t), kinds = s.at(`opt/itemlogistics/releases/${NEW}/system/web-requests`);
    unlinkSync(kinds);
    mkdirSync(kinds);
    assert.equal(s.state(), 'terminal');
    if (asRoot) return;
    chmodSync(s.l.opt, 0);
    try {
        assert.equal(s.state(), 'terminal');
        assert.equal(s.state(NEW, '/srv/app/node/server.mjs'), 'none');
    } finally {
        chmodSync(s.l.opt, 0o755);
    }
});

test('HTTPS is secure enough, and a browser on the server itself; behind a proxy only HTTPS', () => {
    const LOCAL = ['127.0.0.1', '127.8.9.1', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1'];
    const OTHERS = ['192.168.1.20', '::ffff:192.168.1.20', '::', '::1%lo', 'fe80::1%eth0', '0.0.0.0', '127.1', 'localhost', '127.example.com', '127.0.0.1:80', ''];
    const app = (enabled: boolean) => ({ proxy: { enabled, redirectToTls: false } });
    for (const client of [...LOCAL, ...OTHERS]) {
        const local = LOCAL.includes(client);
        assert.equal(isLoopback(client), local, client);
        assert.equal(secureEnough({ https: false, client }, app(false)), local, client);
        assert.equal(secureEnough({ https: false, client }, app(true)), false, `${client} behind a proxy`);
        for (const proxy of [true, false]) assert.equal(secureEnough({ https: true, client }, app(proxy)), true, client);
    }
});

test('one lock: a restore and an update shut each other out, and a second one of the same kind', () => {
    for (const [first, second] of [['restore', 'update'], ['update', 'restore'], ['update', 'update'], ['restore', 'restore']] as const) {
        const release = take(first)!;
        assert.equal(busyWith(), first);
        assert.equal(take(second), null);
        release();
        assert.equal(busyWith(), null);
        const next = take(second)!;
        release(); // once more: it is not its lock any more
        assert.equal(busyWith(), second);
        next();
    }
});

// The bundle, built with the command of `npm run build:server`, and once more as node-folder.sh does it for a test build
const serverDir = fileURLToPath(new URL('..', import.meta.url));
function bundle(outfile: string, extra: string[] = []): void {
    const script = (JSON.parse(readFileSync(join(serverDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts['build:server']!;
    const [program, ...args] = script.split(' ');
    assert.equal(program, 'esbuild');
    const run = spawnSync(join(serverDir, 'node_modules/.bin/esbuild'),
        [...args.map((a) => (a.startsWith('--outfile=') ? `--outfile=${outfile}` : a)), '--log-level=warning', ...extra], { cwd: serverDir, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
}

test('the bundle lists its signing keys and trusts no others; only a test build reads IL_ROOT', async (t) => {
    const work = mkdtempSync(join(tempFolder(t), 'bundles-')), key = newKey('test-o5'), evil = newKey('test-evil');
    const plain = join(work, 'server.mjs'), testBuild = join(work, 'server-test.mjs'), preload = join(work, 'preload.mjs');
    bundle(plain);
    bundle(testBuild, [`--define:__TEST_UPDATE_KEYS__="test-o5:${key.publicKey}"`]);
    writeFileSync(preload, `globalThis.__TEST_UPDATE_KEYS__ = ${JSON.stringify(`test-evil:${evil.publicKey}`)};\n`);
    assert.doesNotMatch(readFileSync(plain, 'utf8'), /typeof __TEST_UPDATE_KEYS__/, 'a normal build has no global to look up');
    const keys = (file: string, node: string[] = []) => {
        const run = spawnSync(process.execPath, [...node, file, 'keys'], { encoding: 'utf8', env: {} });
        assert.equal(run.status, 0, run.stderr);
        return { ids: run.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, string>).map((k) => `${k['slot']} ${k['keyId']}`), stderr: run.stderr };
    };
    const real = slotEntries(TRUSTED_KEYS).map((k) => `${k.slot} ${k.keyId}`);
    for (const node of [[], ['--import', pathToFileURL(preload).href]]) assert.deepEqual(keys(plain, node), { ids: real, stderr: '' });
    assert.deepEqual(keys(testBuild).ids, [...real, 'test test-o5']);
    assert.match(keys(testBuild).stderr, /THIS IS A TEST BUILD/);

    // Both as an installed release whose folders are all there, with root's switch off
    const s = server(t), release = s.l.release(NEW);
    s.file(`opt/itemlogistics/releases/${NEW}/VERSION`, `${NEW}\n`);
    s.file('var/lib/itemlogistics-update/web-off');
    cpSync(REPOSITORY_TEXTS, join(release, 'node', 'texts'), { recursive: true });
    copyWebroot(join(release, 'wwwroot'));
    const app = async (file: string) => {
        copyFileSync(file, s.entry);
        // The bundle for PostgreSQL is in bundle.smoke.ts
        writeFileSync(join(dirname(s.entry), 'postgres.mjs'), `await import(${JSON.stringify(new URL('../src/postgres/worker.ts', import.meta.url).href)});\n`);
        const db = signinDb(t), port = await freePort();
        const token = createSessionStore(db).start({ userId: ALEX.id, username: ALEX.username, persistent: false, replaces: [] })!;
        const running = endsFirst(t, start(s.entry, { env: {
            ...serverEnv(db), ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_LOG_DIR: tempFolder(t), IL_ROOT: s.root,
        } }));
        await running.ready;
        return {
            said: () => running.lines().find((line) => line['msg'] === 'starting')!['updates'],
            page: async (path = '/Settings?tab=info'): Promise<string> => (await fetch(`http://127.0.0.1:${port}${path}`, {
                headers: { Cookie: sessionCookie(token, false, false, Date.now()).split(';')[0]!, 'Accept-Language': 'en' }, redirect: 'manual',
            })).text(),
            stop: async (): Promise<void> => {
                running.child.kill('SIGTERM');
                assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
            },
        };
    };
    const [ELSEWHERE, TERMINAL] = [/Updates are not installed here/, /Updates are installed at the server/];
    const shipped = await app(plain);
    assert.equal(shipped.said(), 'none', 'IL_ROOT is not read');
    assert.match(await shipped.page(), ELSEWHERE);
    await shipped.stop();

    // What a server that is gone left in the inbox goes at the start, and a request is taken over (modules/updates/state.ts)
    const id = 'ab'.repeat(16);
    s.file('var/lib/itemlogistics-update/inbox/left.tar.gz');
    s.file('var/lib/itemlogistics-update/inbox/request', requestText(id));
    const other = await app(testBuild);
    assert.deepEqual(readdirSync(s.l.inbox), ['request']);
    assert.equal(other.said(), 'terminal');
    assert.match(await other.page(), TERMINAL);
    // Asked for each request: root switches requests on
    unlinkSync(s.l.webOffFile);
    const page = await other.page();
    assert.match(page, new RegExp(`<dd>v${NEW.replaceAll('.', '\\.')}</dd>`));
    assert.match(page, /id="update-sheet"/);
    assert.doesNotMatch(page, ELSEWHERE);
    const status = JSON.parse(await other.page('/api/updates/status')) as { version: string; here: unknown; upload: { id: string; phase: string } };
    // In proxy mode, as here, the address of the browser does not count
    assert.deepEqual([status.version, status.here, status.upload.id, status.upload.phase], [NEW, { state: 'ready', secure: false }, id, 'requested']);
    await other.stop();
});

test('the tests run no test build: IL_ROOT is not read here either', () => {
    assert.equal(updaterRoot({ IL_ROOT: '/somewhere' }), '/');
});
