// A certificate with other names from the browser (#103, src/modules/updates/cert-route.ts): who may ask for one and from where,
// what is refused before root sees it, and that the request root takes is written last, in the same place as that of an update.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import fs, { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { busyWith, take } from '../src/hosting/busy.ts';
import type { RootCertificates } from '../src/hosting/root-certificates.ts';
import type { RequestKind, UpdaterState } from '../src/hosting/updater.ts';
import { takeRequest } from '../src/update/inbox.ts';
import { parseRequest, requestText } from '../src/update/web-files.ts';
import { raw } from './front-helpers.ts';
import { holdLock, NOW } from './signin-helpers.ts';
import { rows } from './step7-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';
import { behindFront, HOUR, MINUTE, updateServer, type Ask, type Options } from './updates-helpers.ts';

type Test = Parameters<typeof updateServer>[0];
const PATH = '/api/certificates/names';
const UNDER_WAY = 'Another update or restore is under way. Try again when it is done.';
const NOT_VALID = 'The request is not valid.';
const NO_NAME = 'One of these names is not approved at the server.';
const NO_ADDRESS = 'The server no longer has one of these addresses. Load the page again and choose anew.';
const TOO_MUCH = 'That is too much for one certificate. Choose at most 20 names and addresses.';
const now = new Date(NOW), root = makeCa({ now }), chain = [new X509Certificate(issue(root, { now }).cert), new X509Certificate(root.cert)];
const LISTS = { dns: ['inventar', 'inventar.example.lan'], ips: ['192.168.1.10', 'fd00::10'] };
const known = (names = LISTS): RootCertificates => ({ local: true, names, caEnd: null, next: null, codes: [] });
const names = (dns: unknown = ['inventar'], ips: unknown = [], more: object = {}): Ask => ({ body: JSON.stringify({ dns, ips, ...more }) });

function certServer(t: Test, o: Options = {}) {
    const s = updateServer(t, { ...o, host: { https: { mode: 'manual', chain: () => chain }, certificates: () => known(), ...o.host } });
    // The one lock is that of the whole process
    t.after(() => s.uploads.discard());
    return s;
}

test('from the choice to the request: the answer, the file for root, the entry in the audit history and the status', async (t) => {
    const s = certServer(t);
    const answer = await s.ask(PATH, names(['inventar.example.lan', 'inventar.example.lan'], ['fd00::10']));
    assert.deepEqual([answer.status, answer.headers.get('cache-control')], [202, 'no-store']);
    const { id, ...rest } = await answer.json() as { id: string };
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.deepEqual([rest, s.inbox(), s.mode('request'), busyWith()], [{}, ['request'], 0o600, 'update']);
    const asked = { dns: ['inventar.example.lan'], ips: ['fd00::10'] };
    assert.deepEqual(JSON.parse(s.read('request')), { format: 1, kind: 'cert', id, ...asked });
    const wish = JSON.stringify({ kind: 'cert', ...asked, at: new Date(NOW).toISOString() });
    assert.deepEqual(rows(s.file, "SELECT Value FROM AppSettings WHERE Key = 'server.request'"), [{ Value: wish }]);
    const entries = rows(s.file, 'SELECT e.Username, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id').filter((e) => String(e['Data']).includes('server.request'));
    assert.deepEqual(entries.map((e) => [e['Username'], String(e['Data']).includes(JSON.stringify(wish).slice(1, -1))]), [['alex', true]]);
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'certificate-requested').map((l) => [l['names'], l['user']]), [['inventar.example.lan, fd00::10', 1]]);

    const { upload, waiting } = await s.status();
    assert.deepEqual([upload!['id'], upload!['kind'], upload!['phase'], upload!['by'], upload!['to'], waiting], [id, 'cert', 'requested', 'alex', null, false]);
    // One at a time, of either kind
    for (const [path, ask] of [[PATH, names()], ['signature', { body: 'x' }]] as const) assert.deepEqual(await s.says(s.ask(path, ask)), [409, UNDER_WAY], path);
    // Root finds a request it takes
    const taken = await takeRequest(s.l);
    assert.deepEqual([taken!.why, parseRequest(taken!.text!, ['update', 'cert'])], [null, { id, kind: 'cert', known: true, asked }]);
    s.answered(id, { kind: 'cert', result: 'changed', code: null, from: null, to: null });
    await s.uploads.settle();
    const after = await s.status();
    assert.deepEqual([after.upload, after.last!['id'], after.last!['kind'], busyWith()], [null, id, 'cert', null]);
});

test('only an admin over HTTPS or on the server itself, where the updater takes such a request', async (t) => {
    const states: Record<RequestKind, UpdaterState> = { update: 'ready', cert: 'ready' };
    const s = certServer(t, { host: { updates: (kind = 'update') => states[kind] } });
    for (const role of ['Manager', 'Viewer', 'Staff', null]) assert.equal((await s.ask(PATH, { ...names(), role })).status, 403, String(role));
    const far = { client: '192.0.2.7' };
    assert.deepEqual(await s.says(s.ask(PATH, { ...names(), ...far })), [403, 'The certificate can only be changed over HTTPS, or in a browser on the server itself.']);
    assert.match((await s.says(s.ask(PATH, { ...names(), ...far, lang: 'de' })))[1], /^Das Zertifikat lässt sich nur über HTTPS wechseln/);
    // An updater from before this request, while updates can be installed
    states.cert = 'terminal';
    assert.deepEqual(await s.says(s.ask(PATH, names())), [409, 'The certificate is changed at the server: sudo itemlogistics-cert issue']);
    states.cert = 'restart';
    assert.deepEqual(await s.says(s.ask(PATH, names())), [409, 'After the next restart of the service, the certificate can be changed here.']);
    for (const state of ['dev', 'none'] as const) {
        states.cert = state;
        assert.deepEqual(await s.says(s.ask(PATH, names())), [409, 'This certificate cannot be changed here.']);
    }
    assert.deepEqual([s.inbox(), rows(s.file, "SELECT 1 FROM AppSettings WHERE Key = 'server.request'")], [[], []]);
    states.cert = 'ready';
    assert.equal((await s.ask(PATH, { ...names(), ...far, https: true })).status, 202);
});

test('through the front: no sign-in, no token and another role are stopped before the body', async (t) => {
    const s = certServer(t), body = '{"dns":["inventar"],"ips":[]}';
    const status = async (role: string, o: { cookie?: boolean; token?: boolean } = {}): Promise<number> => {
        const front = await behindFront(t, s, role);
        const headers = { ...(o.cookie === false ? {} : front.cookie), ...(o.token === false ? {} : { RequestVerificationToken: front.token }), 'Content-Type': 'application/json' };
        // A body that is announced and never sent: whoever reads it waits
        if (role !== 'Admin' || Object.keys(o).length > 0) return Number((await raw(front.port,
            `POST ${PATH} HTTP/1.1\r\nHost: h\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: 500\r\nConnection: close\r\n\r\n`)).slice(9, 12));
        return (await fetch(front.base + PATH, { method: 'POST', headers, body })).status;
    };
    assert.equal(await status('Admin', { cookie: false }), 401);
    assert.equal(await status('Admin', { token: false }), 400);
    for (const role of ['Manager', 'Viewer', 'Staff']) assert.equal(await status(role), 403, role);
    assert.deepEqual(s.inbox(), []);
    assert.equal(await status('Admin'), 202);
});

test('on a site run by a provider only the first admin', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => { if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED']; else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before; });
    const s = certServer(t);
    // By the session, as for the mail settings: without one it is nobody
    assert.equal((await s.ask(PATH, names())).status, 403);
    const front = await behindFront(t, s);
    assert.equal((await s.ask(PATH, { ...names(), headers: front.cookie })).status, 202);
});

test('what is no list of names, or too much of it, is refused as that', async (t) => {
    const s = certServer(t, { host: { certificates: () => known({ dns: ['inventar', ...Array.from({ length: 25 }, (_, i) => `${'n'.repeat(60)}.${'m'.repeat(60)}.${'k'.repeat(60)}.${'l'.repeat(50)}.h${i}`)], ips: [] }) } });
    const many = known().names.dns.concat(Array.from({ length: 20 }, (_, i) => `h${i}`));
    for (const body of ['', '{', '[]', 'null', '"x"', '{"dns":["inventar"]}', '{"dns":"inventar","ips":[]}', '{"dns":[1],"ips":[]}', '{"dns":{"0":"inventar","length":1},"ips":[]}',
        '{"dns":["inventar"],"ips":[],"activate":true}']) assert.deepEqual(await s.says(s.ask(PATH, { body })), [400, NOT_VALID], body);
    assert.deepEqual(await s.says(s.ask(PATH, { body: Uint8Array.from([0x22, 0xff, 0x22]) })), [400, NOT_VALID]);
    assert.deepEqual(await s.says(s.ask(PATH, names([], []))), [400, 'Choose at least one name or address.']);
    assert.deepEqual(await s.says(s.ask(PATH, names(many))), [400, TOO_MUCH]);
    // At most 20, but longer than what root reads
    const long = s.ask(PATH, names(Array.from({ length: 16 }, (_, i) => `${'n'.repeat(60)}.${'m'.repeat(60)}.${'k'.repeat(60)}.${'l'.repeat(63)}.h${i}`)));
    assert.deepEqual(await s.says(long), [400, TOO_MUCH]);
    assert.deepEqual(await s.says(s.ask(PATH, { body: `{"dns":["${'x'.repeat(5000)}"],"ips":[]}` })), [413, TOO_MUCH]);
    // The longest the app takes is one root can read
    const most = { dns: Array.from({ length: 16 }, (_, i) => `${'n'.repeat(60)}.${'m'.repeat(60)}.${'k'.repeat(60)}.${'l'.repeat(50)}.h${i}`), ips: [] as string[] };
    assert.ok(Buffer.byteLength(requestText('0'.repeat(32), most)) <= 4096);
    assert.equal((await s.ask(PATH, names(most.dns))).status, 202);
    assert.notEqual(parseRequest(s.read('request'), ['cert']), null);
});

test('a name or an address root has not named is refused at once, also when nothing is known', async (t) => {
    let state: RootCertificates | null = known();
    const s = certServer(t, { host: { certificates: () => state } });
    assert.deepEqual(await s.says(s.ask(PATH, names(['inventar', 'other.example.lan']))), [400, NO_NAME]);
    assert.deepEqual(await s.says(s.ask(PATH, names(['Inventar']))), [400, NO_NAME]);
    assert.deepEqual(await s.says(s.ask(PATH, names(['inventar'], ['192.168.1.11']))), [400, NO_ADDRESS]);
    // Neither of the lists stands for the other
    assert.deepEqual(await s.says(s.ask(PATH, names(['192.168.1.10']))), [400, NO_NAME]);
    // The lists of the last night are another one's now
    state = known({ dns: ['inventar'], ips: ['192.168.1.20'] });
    assert.deepEqual(await s.says(s.ask(PATH, names([], ['192.168.1.10']))), [400, NO_ADDRESS]);
    state = null;
    assert.deepEqual(await s.says(s.ask(PATH, names())), [400, NO_NAME]);
    assert.deepEqual([s.inbox(), busyWith(), rows(s.file, "SELECT 1 FROM AppSettings WHERE Key = 'server.request'")], [[], null, []]);
});

test('without HTTPS from a file in this server there is nothing to change', async (t) => {
    const NETWORK = 'HTTPS is off, or it does not use this certificate. Check the tab "Network".';
    for (const o of [{ host: { https: null } }, { host: { https: { mode: 'letsencrypt', chain: () => chain } } }, { proxy: true }] as const)
        assert.deepEqual(await (({ says, ask }) => says(ask(PATH, { ...names(), https: true })))(certServer(t, o)), [409, NETWORK]);
});

test('not beside a restore, a run of root or its pause', async (t) => {
    const s = certServer(t), release = take('restore')!;
    assert.deepEqual(await s.says(s.ask(PATH, names())), [409, UNDER_WAY]);
    release();
    s.answered('a'.repeat(32), { state: 'running', result: null, code: null, finished: null });
    assert.deepEqual(await s.says(s.ask(PATH, names())), [409, UNDER_WAY]);
    s.answered('a'.repeat(32), { next: new Date(NOW + 5 * MINUTE).toISOString() });
    const [status, text] = await s.says(s.ask(PATH, names()));
    assert.equal(status, 409);
    assert.match(text, /^The server takes the next request from \d\d:\d\d on\.$/);
    s.time.now += 5 * MINUTE;
    assert.equal((await s.ask(PATH, names())).status, 202);
});

test('an upload left lying gives way to it, and only once the request is there', async (t) => {
    let locked = false;
    const s = certServer(t, { wrap: (db) => ({ ...db, write: (who, body, o) => db.write(who, body, locked ? { ...o, deadlineMs: 300 } : o) }) });
    const id = await s.upload();
    assert.equal((await s.says(s.ask(PATH, names(['other']))))[0], 400);
    assert.deepEqual([s.uploads.current!.id, s.inbox().length], [id, 2], 'a refused one takes nothing');
    // The data is locked: the upload is there again and can be installed
    const lock = await holdLock(s.file);
    locked = true;
    assert.deepEqual(await s.says(s.ask(PATH, names())), [503, 'The data is in use right now. Try again.']);
    await lock.release();
    locked = false;
    assert.deepEqual([s.uploads.current!.id, s.uploads.current!.phase, s.inbox(), busyWith()], [id, 'checked', [`${id}.sig.json`, `${id}.tar.gz`], null]);
    const asked = await s.ask(PATH, names()), request = await asked.json() as { id: string };
    assert.deepEqual([asked.status, s.inbox(), s.uploads.current!.id], [202, ['request'], request.id]);
});

test('a request that cannot be written leaves nothing behind', async (t) => {
    const s = certServer(t), real = fs.renameSync;
    t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('no room'), { code: 'ENOSPC' }); });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.equal((await s.ask(PATH, names())).status, 500);
    assert.deepEqual([busyWith(), s.uploads.current, s.hasRequest()], [null, null, false]);
    fs.renameSync = real;
    syncBuiltinESMExports();
    assert.equal((await s.ask(PATH, names())).status, 202);
});

test('root does not begin: taken back after ten minutes; one that is there at a start is taken over', async (t) => {
    const s = certServer(t), { id } = await (await s.ask(PATH, names())).json() as { id: string };
    s.time.now += 31_000;
    assert.equal((await s.status()).waiting, true);
    s.time.now += 10 * MINUTE;
    await s.uploads.settle();
    const { upload } = await s.status();
    assert.deepEqual([upload!['id'], upload!['kind'], upload!['phase'], s.inbox(), busyWith()], [id, 'cert', 'withdrawn', [], null]);
    // The next one takes its place
    const next = await (await s.ask(PATH, names())).json() as { id: string };
    assert.notEqual(next.id, id);
    s.uploads.discard();

    writeFileSync(s.inInbox('request'), requestText('b'.repeat(32), { dns: ['inventar'], ips: [] }));
    fs.utimesSync(s.inInbox('request'), s.time.now / 1000, s.time.now / 1000);
    const later = s.start();
    await later.begin();
    t.after(() => later.discard());
    assert.deepEqual([later.current!.id, later.current!.kind, later.current!.phase, busyWith()], ['b'.repeat(32), 'cert', 'requested', 'update']);
    s.time.now += HOUR;
    await later.settle();
    assert.equal(busyWith(), null);
});
