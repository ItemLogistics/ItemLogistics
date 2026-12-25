// The inbox of an update from the browser (docs/offline-updates.md, section 4.3): what a request may be, that it is
// gone after every run whatever it was, that the updater looks at nothing else there, and the forms of request and
// answer, which are read for good.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, truncateSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { openInbox } from '../src/update/inbox.ts';
import { CODES, newAnswer, parseAnswer, parseRequest, readAnswer, requestText, writeAnswer } from '../src/update/web-files.ts';
import { KINDS } from '../src/update/web-run.ts';
import { newKey, workFolder } from './update-helpers.ts';
import { healthAnswer, healthServer, makeRoot, NEW, OLD, writeSignedPackage } from './update-root.ts';
import { answer, ask, failing, fullDisk, makeInbox, newId, othersFile, snapshot, webServer, type Web } from './update-web.ts';

const dir = workFolder();
const key = newKey('test-inbox');
let active: Web | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);
const setup = (): Web => (active = webServer(dir, key, port));

/** Nothing was stopped, switched or left behind. */
function untouched({ l, fake, app }: Web, what: string): void {
    assert.deepEqual(app(), [], what);
    assert.equal(fake.active, true, what);
    assert.equal(readlinkSync(l.current), `releases/${OLD}`, what);
    assert.deepEqual([readdirSync(l.releases), readdirSync(l.staging), readdirSync(l.backups)], [[OLD], [], []], what);
    assert.equal(existsSync(l.stateFile) || existsSync(l.lockFile) || existsSync(l.statusFile), false, what);
}

test('no request: nothing to do, whatever else lies there', async () => {
    const w = setup();
    writeFileSync(join(w.l.inbox, 'other.tar.gz'), 'x');
    assert.equal(await w.run('run'), 0);
    assert.equal(existsSync(w.l.webFile), false);
    assert.deepEqual(readdirSync(w.l.inbox), ['other.tar.gz']);
    untouched(w, 'none');
});

test('a request that is no plain file of the app, or not in its form: gone, no answer, nothing touched', async (t) => {
    const outside = join(dir, 'outside');
    writeFileSync(outside, requestText(newId()));
    const cases: [string, (path: string, id: string) => void][] = [
        ['a link', (path) => symlinkSync(outside, path)],
        ['a link to nothing', (path) => symlinkSync(join(dir, 'nothing'), path)],
        ['a pipe', (path) => void execFileSync('mkfifo', [path])],
        ['a second name', (path) => linkSync(outside, path)],
        ['4097 bytes', (path, id) => writeFileSync(path, requestText(id).padEnd(4097))],
        ['nothing in it', (path) => writeFileSync(path, '')],
        ['not UTF-8', (path) => writeFileSync(path, Buffer.from([0x7b, 0xff, 0x7d]))],
        ['no JSON', (path) => writeFileSync(path, 'update')],
        ['a list', (path) => writeFileSync(path, '[]')],
        ['one field more', (path, id) => writeFileSync(path, JSON.stringify({ format: 1, kind: 'update', id, reinstall: true }))],
        ['no kind', (path, id) => writeFileSync(path, JSON.stringify({ format: 1, id }))],
        ['a format as text', (path, id) => writeFileSync(path, JSON.stringify({ format: '1', kind: 'update', id }))],
        ['an id with a path', (path, id) => writeFileSync(path, requestText(`../${id.slice(3)}`))],
        ['an id in upper case', (path, id) => writeFileSync(path, requestText(id.toUpperCase()))],
        ['a short id', (path, id) => writeFileSync(path, requestText(id.slice(1)))],
    ];
    for (const [what, make] of cases) {
        const w = setup();
        const id = ask(w.l, good);
        rmSync(join(w.l.inbox, 'request'));
        make(join(w.l.inbox, 'request'), id);
        assert.equal(await w.run('run'), 1, what);
        assert.deepEqual(readdirSync(w.l.inbox).sort(), [`${id}.sig.json`, `${id}.tar.gz`], `${what}: only the request is gone`);
        assert.equal(existsSync(w.l.webFile), false, what);
        assert.equal(w.err.length, 1, `${what}: ${w.err.join('\n')}`);
        assert.equal(w.unwatched(), false, what);
        untouched(w, what);
        assert.equal(await w.run('run'), 0, `${what}: the second start finds nothing`);
    }
    assert.ok(existsSync(outside), 'what a link points at stays');

    const w = setup();
    const id = ask(w.l, good);
    await othersFile(t, join(dir, 'probe'), (size) => size === requestText(id).length);
    assert.equal(await w.run('run'), 1);
    assert.match(w.err.join('\n'), /belongs to the user \d+, not to \d+/);
    assert.deepEqual([existsSync(join(w.l.inbox, 'request')), existsSync(w.l.webFile)], [false, false]);
    untouched(w, 'another owner');
});

test('4096 bytes are not too many', async () => {
    const w = setup();
    const id = ask(w.l, good, (i) => requestText(i).padEnd(4096));
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    assert.equal(answer(w.l).id, id);
});

test('a folder in the place of a file is put aside, empty or full; nothing in it is touched', async () => {
    for (const name of ['request', 'signature', 'package'] as const) {
        for (const full of [false, true]) {
            const w = setup();
            const id = ask(w.l, good);
            const path = join(w.l.inbox, { request: 'request', signature: `${id}.sig.json`, package: `${id}.tar.gz` }[name]);
            rmSync(path);
            mkdirSync(path);
            if (full) {
                mkdirSync(join(path, 'deep'));
                writeFileSync(join(path, 'deep/file'), 'kept');
            }
            assert.equal(await w.run('run'), 1);
            assert.equal(existsSync(join(w.l.inbox, 'request')), false);
            untouched(w, name);
            if (name !== 'request') {
                assert.deepEqual([answer(w.l).result, answer(w.l).code], ['refused', 'request']);
                continue;
            }
            const [aside] = readdirSync(w.l.inbox).filter((n) => /^\.gone-[0-9a-f]{32}$/.test(n));
            assert.ok(aside);
            if (full) assert.equal(readFileSync(join(w.l.inbox, aside, 'deep/file'), 'utf8'), 'kept');
        }
    }
});

test('the two files of the id: anything but a plain file of the app that fits the signature is refused', async (t) => {
    const other = join(dir, 'other-file');
    writeFileSync(other, 'x');
    const put = (l: Web['l'], name: string, make: (path: string) => void) => {
        rmSync(join(l.inbox, name));
        make(join(l.inbox, name));
    };
    const makes: [string, (path: string) => void][] = [
        ['missing', () => {}], ['a link', (path) => symlinkSync(other, path)], ['a link to nothing', (path) => symlinkSync(join(dir, 'no'), path)],
        ['a pipe', (path) => void execFileSync('mkfifo', [path])], ['a second name', (path) => linkSync(other, path)],
    ];
    for (const end of ['.sig.json', '.tar.gz']) {
        for (const [what, make] of makes) {
            const w = setup();
            const id = ask(w.l, good);
            put(w.l, `${id}${end}`, make);
            assert.equal(await w.run('run'), 1);
            assert.deepEqual([answer(w.l).id, answer(w.l).result, answer(w.l).code], [id, 'refused', 'request'], `${end} ${what}`);
            assert.deepEqual(readdirSync(w.l.inbox), [], `${end} ${what}`);
            untouched(w, `${end} ${what}`);
        }
    }
    assert.equal(readFileSync(other, 'utf8'), 'x');
    const sizes: [string, string, (path: string) => void, string][] = [
        ['a signature of 4097 bytes', '.sig.json', (path) => writeFileSync(path, readFileSync(good.sigPath, 'utf8').padEnd(4097)), 'request'],
        ['a package that is longer', '.tar.gz', (path) => writeFileSync(path, Buffer.concat([readFileSync(good.path), Buffer.alloc(1)])), 'package'],
        ['a package that is shorter', '.tar.gz', (path) => {
            writeFileSync(path, readFileSync(good.path));
            truncateSync(path, 100);
        }, 'package'],
    ];
    for (const [what, end, make, code] of sizes) {
        const w = setup();
        const id = ask(w.l, good);
        put(w.l, `${id}${end}`, make);
        assert.equal(await w.run('run'), 1);
        assert.equal(answer(w.l).code, code, what);
        assert.deepEqual(readdirSync(w.l.inbox), [], what);
        untouched(w, what);
    }
    const w = setup();
    ask(w.l, good);
    await othersFile(t, join(dir, 'probe2'), (size) => size === readFileSync(good.path).length);
    assert.equal(await w.run('run'), 1);
    assert.equal(answer(w.l).code, 'request');
    untouched(w, 'a package of another user');
});

test('5,000 other files beside a good request: it is installed, and they stay', async () => {
    const w = setup();
    for (let i = 0; i < 5000; i++) writeFileSync(join(w.l.inbox, `${String(i).padStart(4, '0')}.ready`), '');
    ask(w.l, good);
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    assert.equal(answer(w.l).result, 'updated');
    assert.equal(readdirSync(w.l.inbox).length, 5000);
});

test('whatever goes wrong before the lock: the request is gone, or nobody watches for it any more; the app runs on', async (t) => {
    const breaks: [string, (w: Web, t: import('node:test').TestContext) => unknown][] = [
        ['no inbox', ({ l }) => rmSync(l.inbox, { recursive: true })],
        ['the inbox is a link', ({ l }) => {
            rmSync(l.inbox, { recursive: true });
            symlinkSync(dir, l.inbox);
        }],
        ['the inbox is a file', ({ l }) => {
            rmSync(l.inbox, { recursive: true });
            writeFileSync(l.inbox, '');
        }],
        ['others may write in its parent', ({ l }) => chmodSync(l.updateDir, 0o777)],
        ['the request cannot be looked at', (_, s) => failing(s, 'lstat', /inbox\/request$/, 'EIO')],
        ['the request cannot be opened', (_, s) => failing(s, 'open', /inbox\/request$/, 'EIO')],
        ['the request cannot be removed', (_, s) => failing(s, 'unlink', /inbox\/request$/, 'EBUSY')],
        ['a folder that cannot be put aside', ({ l }, s) => {
            rmSync(join(l.inbox, 'request'));
            mkdirSync(join(l.inbox, 'request'));
            failing(s, 'rename', /inbox\/request$/, 'EBUSY');
        }],
        ['web.json cannot be read', ({ l }) => mkdirSync(l.webFile)],
        ['web-off cannot be looked at', (_, s) => failing(s, 'lstat', /web-off$/, 'EIO')],
        ['systemctl says nothing', (w) => { w.extra = { systemctl: async (...a) => { w.fake.calls.push(a.join(' ')); return { code: 1, stdout: '', stderr: 'no' }; } }; }],
        ['the state of the pause is not valid', ({ l }) => writeFileSync(l.webStateFile, '{}')],
        ['state.json is not valid', ({ l }) => writeFileSync(l.stateFile, '{}')],
        ['no release is installed', ({ l }) => rmSync(l.current)],
        ['the failed versions are not valid', ({ l }) => writeFileSync(l.failedFile, '{}')],
        ['the disk is full at the lock', (_, s) => fullDisk(s, join(dir, 'probe3'), /^\d+ apply\n$/)],
        ['the disk is full at web.json', (_, s) => fullDisk(s, join(dir, 'probe4'), /^\{"format":1,"id":/)],
        ['the disk is full for everything', (_, s) => fullDisk(s, join(dir, 'probe5'), /./)],
    ];
    for (const [what, damage] of breaks) {
        await t.test(what, async (s) => {
            const w = setup();
            ask(w.l, good);
            await damage(w, s);
            assert.equal(await w.run('run'), 1);
            const gone = !existsSync(join(w.l.inbox, 'request'));
            assert.ok(gone || w.unwatched(), w.err.join('\n'));
            if (what.startsWith('the inbox') || what === 'no inbox' || what.includes('cannot be removed')) assert.ok(w.unwatched());
            else if (gone) assert.equal(w.unwatched(), false);
            assert.deepEqual(w.app(), []);
            assert.equal(existsSync(w.l.lockFile), false, 'the lock is free again');
            assert.equal(existsSync(w.l.statusFile), false);
        });
    }
});

test('a request that cannot be removed is answered by its name, and nothing is installed', async (t) => {
    const w = setup();
    const id = ask(w.l, good);
    failing(t, 'unlink', /inbox\/request$/, 'EBUSY');
    assert.equal(await w.run('run'), 1);
    assert.deepEqual([answer(w.l).id, answer(w.l).state, answer(w.l).code], [id, 'done', 'inbox']);
    untouched(w, 'stuck');
});

test('an inbox of root is none, and files of the app are never those of root', async () => {
    const { l } = makeRoot(dir);
    makeInbox(l);
    assert.equal((await openInbox(l)).rule.links, 1);
    await assert.rejects(openInbox({ ...l, root: '/' }), /belongs to root, not to the service user/);
});

test('the form of a request: format 1, a known kind, an id; an unknown format or kind keeps its id for the answer', async () => {
    const id = newId();
    const parse = (value: unknown) => parseRequest(JSON.stringify(value), KINDS);
    assert.deepEqual(parseRequest(requestText(id), KINDS), { id, kind: 'update', known: true });
    assert.deepEqual(parse({ format: 2, kind: 'update', id, more: [] }), { id, kind: 'update', known: false });
    assert.deepEqual(parse({ format: 1, kind: 'later', id, dns: ['a'], ips: [] }), { id, kind: 'later', known: false });
    assert.deepEqual(parse({ format: 1, kind: '\u001b[2J', id }), { id, kind: null, known: false });
    for (const [what, value] of [['format', 2], ['kind', 'later']] as const) {
        const w = setup();
        const asked = ask(w.l, good, (i) => JSON.stringify({ format: 1, kind: 'update', id: i, [what]: value }));
        assert.equal(await w.run('run'), 1);
        assert.deepEqual([answer(w.l).id, answer(w.l).result, answer(w.l).code], [asked, 'refused', 'unknown']);
        untouched(w, what);
    }
});

test('format 1 of the answer: missing fields are null, unknown ones ignored, another format unreadable', async () => {
    const { l } = makeRoot(dir);
    assert.equal(await readAnswer(l.webFile), null);
    const full = { ...newAnswer(newId(), 'update', new Date()), from: OLD, to: NEW };
    await writeAnswer(l.webFile, full);
    assert.deepEqual(await readAnswer(l.webFile), full);
    assert.deepEqual(Object.keys(answer(l)), ['format', 'id', 'kind', 'state', 'stopped', 'result', 'code', 'from', 'to', 'needMb', 'freeMb',
        'next', 'message', 'started', 'finished'], 'these fields stay: an app of another version reads them');
    const id = newId();
    assert.deepEqual(parseAnswer(JSON.stringify({ format: 1, id, state: 'done', new: 1, code: 'later', from: '../x', needMb: '5', next: 'soon' })), {
        ...newAnswer(id, null, new Date()), state: 'done', code: 'other', started: null,
    });
    for (const text of ['', '{', '[]', '{"format":2}', JSON.stringify({ format: 1, id: 'x', state: 'done' }), JSON.stringify({ format: 1, id, state: 'open' })]) {
        writeFileSync(l.webFile, text);
        assert.equal(await readAnswer(l.webFile), 'unreadable', text);
    }
    assert.equal(new Set(CODES).size, 17);
});

test('a refused request leaves every other file as it is', async () => {
    const w = setup();
    writeFileSync(join(w.l.inbox, '.part'), 'on its way');
    const before = snapshot(w.l.inbox);
    writeFileSync(join(w.l.inbox, 'request'), 'x');
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(snapshot(w.l.inbox), before);
});
