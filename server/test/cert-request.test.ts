// A request from the browser for a certificate with other names (update/cert-request.ts, web-run.ts): what root gives a
// certificate for and what it refuses by which name, that the look with the lock held counts, and the list the app chooses
// from. The switch itself: cert-request-switch.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { pem } from '../src/tls/x509.ts';
import { CERT_CODES, CODES, MAX_REQUEST, parseRequest } from '../src/update/web-files.ts';
import { openDb, POSTGRES } from './any-db.ts';
import { certServer, DAY, HOST, NOW, ranAs, settingsOf } from './cert-helpers.ts';
import { issue as foreignCert, makeCa } from './tls-helpers.ts';
import { answer, makeInbox, newId, webState } from './update-web.ts';
import {
    appCalls, ask, atLook, caState, cert, details, dir, FULL, host, inData, IP, IP6, issued, LATE, marked, names, ready,
    refused, RESTART, serial, served, serverFile, shortApp, servers, setCaState, SHOP, SHORT, text, written,
} from './cert-request-helpers.ts';

test('other names: issued, served, marked as asked for in the browser, and the app can choose from the same names after it', async (t) => {
    const s = await ready('real');
    const before = issued(s), old = serial(served(s));
    // A CA that waits, and a ca.crt that is wrong: the app gets the CA of the new certificate for the devices
    await cert(s, 'rollover');
    writeFileSync(inData(s, 'ca.crt'), 'wrong');
    setCaState(s, { renewFailed: { at: NOW.toISOString(), message: 'disk full' } });
    rmSync(join(s.root, 'runuser-users'), { force: true });
    // In the order of the server's own list, each once, whatever the spelling
    const files = written(t);
    const said = await ask(s, [[SHOP, 'INVENTAR', FULL, SHOP], ['fd00::1:0:0:0:5', IP]], {
        // The app, or a page that is open twice, asks once more just before the stop: that request goes with this one
        systemctl: async (...args) => {
            if (args[0] === 'stop') writeFileSync(join(s.l.inbox, 'request'), text(newId(), [FULL], []));
            return await s.sc(...args);
        },
    });
    assert.deepEqual([said.result, said.code, said.stopped], ['changed', null, true], said.message!);
    assert.deepEqual(names(s), { dns: [SHORT, FULL, SHOP], ips: [IP, 'fd00:0:0:1::5'] });
    assert.deepEqual(appCalls(s), RESTART);
    const made = serial(served(s));
    assert.notEqual(made, old);
    assert.deepEqual([issued(s).filter((name) => !before.includes(name)), marked(s)], [[made], [made]]);
    assert.deepEqual([caState(s).lastIssued, caState(s).renewFailed], [made, null], 'a failed renewal is over');
    assert.equal(new X509Certificate(served(s)).validToDate.getTime() - LATE.getTime(), 396 * DAY - 1000, 'the default days');
    assert.deepEqual(settingsOf(s.place), { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort) });
    const ca = new X509Certificate(readFileSync(inData(s, 'ca.crt')));
    assert.equal(ca.fingerprint256, new X509Certificate(readFileSync(join(s.l.ca, 'ca.crt'))).fingerprint256);
    assert.ok(new X509Certificate(served(s)).verify(ca.publicKey), 'the CA that issued it, not the one that waits');
    // Running is said first, so that the renewal waits; before the stop once more; status.json is written before the end
    assert.deepEqual(files.filter((name) => ['web.json', 'https.pfx', 'status.json'].includes(name)), ['web.json', 'web.json', 'https.pfx', 'status.json', 'web.json']);
    assert.deepEqual([details(s).dns, details(s).names], [[SHORT, FULL, SHOP], { dns: [SHORT, FULL, SHOP], ips: [IP, 'fd00:0:0:1::5'] }]);
    assert.equal(JSON.stringify(said).includes(made), false, 'the answer names no folder');

    // Beside the running app only the transient unit runs something as the service user; runuser once, after the stop. With PostgreSQL that is such a unit too
    assert.deepEqual(readFileSync(join(s.root, 'systemd-run-args'), 'utf8').trim().split('\n').slice(-4), ['https', POSTGRES ? 'use-local' : 'status', '--data', s.l.data]);
    assert.deepEqual([ranAs(s), existsSync(join(s.root, 'runuser-users'))], ['itemlogistics\n', !POSTGRES]);

    // The pause: a minute, and it takes neither the lock nor the app
    assert.deepEqual([webState(s.l).failures, webState(s.l).blocked, Date.parse(said.next!) - LATE.getTime()], [0, [], 60_000]);
    await refused(s, 'wait', [[FULL], []]);

    // Without the full name, by the address alone
    const less = await ask(s, [[], [IP]], { now: new Date(LATE.getTime() + 60_000) });
    assert.deepEqual([less.result, names(s)], ['changed', { dns: [], ips: [IP] }]);
});

test('what is no request for a certificate: extra fields, wrong types, none or too many names, wildcards, wrong labels, zones', async () => {
    const s = await ready();
    const twenty = Array<string>(19).fill(FULL);
    for (const request of [
        text('ID', [FULL], [IP], { days: 825 }), text('ID', [FULL], [IP], { port: 8443 }), text('ID', [FULL], [IP], { domain: 'example.com' }),
        text('ID', FULL, []), text('ID', [FULL, 1], []), text('ID', [[FULL]], []), text('ID', null, [IP]), text('ID', { 0: FULL }, []),
        JSON.stringify({ format: 1, kind: 'cert', id: 'ID', dns: [FULL] }), JSON.stringify({ format: 1, kind: 'cert', id: 'ID' }),
        text('ID', [], []), text('ID', [...twenty, FULL], [IP]),
        text('ID', ['*.lager.example'], []), text('ID', ['*'], []), text('ID', [''], []), text('ID', [`${FULL}.`], []), text('ID', ['-a.lager.example'], []),
        text('ID', ['a b.lager.example'], []), text('ID', [`${FULL}\u0000.example.com`], []), text('ID', [IP], []), text('ID', ['ｓhop.lager.example'], []),
        text('ID', [], ['192.168.10.05']), text('ID', [], ['192.168.10.0/24']), text('ID', [], ['fe80::1%eth0']), text('ID', [], [FULL]), text('ID', [], ['']),
    ]) await refused(s, 'request', request);
    assert.doesNotMatch((await refused(s, 'request', text('ID', ['\u001b[2J\n'], []))).message!, /[\u0000-\u001f]/);

    const all = await ask(s, [[...twenty], [IP6]]);
    assert.deepEqual([all.result, names(s)], ['changed', { dns: [FULL], ips: ['fd00:0:0:1::5'] }], 'twenty');

    // Nothing else is a kind, and without an id there is nobody to answer
    const id = newId();
    const parsed = (value: unknown) => parseRequest(JSON.stringify(value), ['update', 'cert']);
    assert.deepEqual(parsed({ format: 1, kind: 'cert', id, dns: [FULL], ips: [] }), { id, kind: 'cert', known: true, asked: { dns: [FULL], ips: [] } });
    for (const kind of ['certs', 'init', 'import', 'rollover', 'export', 'use']) assert.equal(parsed({ format: 1, kind, id, dns: [FULL], ips: [] })!.known, false);
    assert.equal(parsed({ format: 2, kind: 'cert', id, dns: [FULL], ips: [] })!.known, false);
    assert.equal(parsed({ format: 1, kind: 'cert', id: 'x', dns: [FULL], ips: [] }), null);
    assert.ok(text(id, Array(20).fill('n'.repeat(180)), []).length < MAX_REQUEST, 'twenty long names fit');
});

test('addresses the server does not have, names nobody approved, names outside the CA', async () => {
    const s = await ready();
    for (const ip of ['192.0.2.1', '192.168.10.6', '10.0.0.1', '127.0.0.1', '::1', 'fd00::5', '::ffff:192.168.10.5']) await refused(s, 'address', [[FULL], [ip]]);
    for (const name of ['new.lager.example', 'lager.example', 'www.example.com', 'localhost', `x.${SHOP}`]) await refused(s, 'name', [[FULL, name], [IP]]);

    // A certificate that somebody put into issued/ or that the app serves approves nothing
    const foreign = foreignCert(makeCa({ now: NOW, domains: ['lager.example'] }), { dns: ['foreign.lager.example'], ips: [], now: NOW });
    mkdirSync(join(s.l.ca, 'issued', 'a'.repeat(32)));
    writeFileSync(join(s.l.ca, 'issued', 'a'.repeat(32), 'server.crt'), pem('CERTIFICATE', foreign.cert));
    await refused(s, 'name', [['foreign.lager.example'], []]);

    // An own name outside the limits of the CA
    const moved = { ...host, hosts: '127.0.1.1 inventar.other.example inventar\n' };
    assert.match((await refused(s, 'name', [['inventar.other.example'], []], { host: moved })).message!, /outside the CA's names/);
    // The address has gone since the page was opened
    await refused(s, 'address', [[FULL], [IP]], { host: { ...HOST, interfaces: {} } });
    // The first check that fails gives the name
    await refused(s, 'address', [['new.lager.example'], ['192.0.2.1']]);
});

test('the server has another address now: the refusal renews the list the app chooses from, and the new address can be asked for', async () => {
    const s = await ready();
    const moved = { ...HOST, interfaces: { eth0: [{ address: '192.168.10.6', family: 'IPv4', internal: false }] } };
    const list = () => details(s).names.ips, change = () => statSync(s.l.statusFile, { bigint: true }).ctimeNs;
    assert.deepEqual(list(), [IP, 'fd00:0:0:1::5']);
    // While somebody holds the lock it stays as it is
    mkdirSync(join(s.l.proc, '4243'), { recursive: true });
    writeFileSync(join(s.l.proc, '4243/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0cert\0issue\0');
    writeFileSync(s.l.lockFile, '4243 cert issue\n');
    const id = newId();
    writeFileSync(join(s.l.inbox, 'request'), text(id, [FULL], [IP]));
    assert.equal(await s.update(['run'], { host: moved, now: LATE }), 1);
    assert.deepEqual([answer(s.l).id, answer(s.l).code, list(), readFileSync(s.l.lockFile, 'utf8')], [id, 'address', [IP, 'fd00:0:0:1::5'], '4243 cert issue\n']);
    rmSync(s.l.lockFile);
    rmSync(join(s.l.proc, '4243'), { recursive: true });

    await refused(s, 'address', [[FULL], [IP]], { host: moved });
    assert.deepEqual(list(), ['192.168.10.6']);
    // What is right is not written again
    const last = change();
    await refused(s, 'address', [[FULL], [IP]], { host: moved });
    assert.equal(change(), last);
    const now = await ask(s, [[FULL], ['192.168.10.6']], { host: moved });
    assert.equal(now.result, 'changed', now.message!);
    assert.deepEqual(names(s).ips, ['192.168.10.6']);
});

test('a name that was taken out is refused, also when the served certificate has it, and `use` of that one does not bring it back', async () => {
    const s = await ready();
    assert.equal((await ask(s, [[FULL, SHOP], [IP]])).result, 'changed');
    const withShop = serial(served(s));
    await cert(s, 'names', '--remove', SHOP);
    const now = new Date(LATE.getTime() + DAY);
    await refused(s, 'name', [[FULL, SHOP], [IP]], { now });
    await refused(s, 'name', [[SHOP], []], { now });
    await cert(s, 'use', withShop);
    await refused(s, 'name', [[SHOP, SHORT], []], { now });
    assert.equal((await ask(s, [[FULL], [IP]], { now })).result, 'changed');
    assert.deepEqual(names(s).dns, [FULL]);
});

test('no CA, a certificate of somebody else, HTTPS off, on Let\'s Encrypt or behind a proxy', async () => {
    const none = await certServer(dir);
    servers.push(none);
    makeInbox(none.l);
    await refused(none, 'no-ca', [[FULL], [IP]]);

    const s = await ready('real');
    const setting = async (key: string, value: string) => {
        const db = openDb(s.place);
        db.prepare('UPDATE AppSettings SET Value = ? WHERE Key = ?').run(value, key);
        db.close();
    };
    await setting('https.enabled', 'false');
    await refused(s, 'settings', [[SHOP], []]);
    await setting('https.enabled', 'true');
    await setting('https.mode', 'letsencrypt');
    await refused(s, 'settings', [[SHOP], []]);
    await setting('https.mode', 'manual');
    s.environment = 'ITEMLOGISTICS_PROXY_PORT=5050';
    await refused(s, 'settings', [[SHOP], []]);
    s.environment = '';
    // A release that does not know the question
    const server = serverFile(s), good = readFileSync(server, 'utf8');
    writeFileSync(server, 'process.exit(2);\n');
    await refused(s, 'settings', [[SHOP], []]);
    writeFileSync(server, good);

    const pfx = readFileSync(inData(s, 'https.pfx'));
    const foreign = foreignCert(makeCa({ now: NOW, domains: ['lager.example'] }), { dns: [FULL], ips: [], now: NOW });
    writeFileSync(inData(s, 'https.pfx'), pkcs12({ key: foreign.key, cert: foreign.cert, chain: [] }));
    await refused(s, 'no-ca', [[SHOP], []]);
    rmSync(inData(s, 'https.pfx'));
    await refused(s, 'no-ca', [[SHOP], []]);
    writeFileSync(inData(s, 'https.pfx'), pfx);
    shortApp(s);
    assert.equal((await ask(s, [[SHOP], []])).result, 'changed');
});

test('the same names again: only when the last renewal failed or one is due; and not from a CA that ends soon', async () => {
    const s = await ready();
    for (const same of [[[FULL], [IP]], [[FULL.toUpperCase(), FULL], [IP, IP]]] as [string[], string[]][]) await refused(s, 'same', same);
    setCaState(s, { renewFailed: { at: NOW.toISOString(), message: 'disk full' } });
    assert.equal((await ask(s, [[FULL], [IP]])).result, 'changed');
    assert.equal(caState(s).renewFailed, null);

    const end = new X509Certificate(served(s)).validToDate.getTime();
    await refused(s, 'same', [[FULL], [IP]], { now: new Date(end - 60 * DAY) });
    assert.equal((await ask(s, [[FULL], [IP]], { now: new Date(end - 60 * DAY + 1000) })).result, 'changed');

    const caEnd = new X509Certificate(readFileSync(join(s.l.ca, 'ca.crt'))).validToDate.getTime();
    await refused(s, 'ca-end', [[SHOP], []], { now: new Date(caEnd - 30 * DAY) });
    assert.equal((await ask(s, [[SHOP], []], { now: new Date(caEnd - 30 * DAY - 1000) })).result, 'changed');
    assert.equal(new X509Certificate(served(s)).validToDate.getTime(), caEnd);
});

test('the moment: switched off, an app that is down, an open run, another updater', async () => {
    const s = await ready();
    writeFileSync(s.l.webOffFile, '');
    await refused(s, 'off', [[SHOP], []]);
    rmSync(s.l.webOffFile);
    s.active = false;
    await refused(s, 'stopped', [[SHOP], []]);
    assert.equal(s.active, false, 'a request starts nothing');
    s.active = true;
    writeFileSync(s.l.stateFile, '{"format":1,"command":"apply","step":"verify","from":"1.9.0","to":"1.10.0","set":null}\n');
    await refused(s, 'open', [[SHOP], []]);
    rmSync(s.l.stateFile);
    mkdirSync(join(s.l.proc, '4243'), { recursive: true });
    writeFileSync(join(s.l.proc, '4243/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0cert\0issue\0');
    writeFileSync(s.l.lockFile, '4243 cert issue\n');
    const id = newId();
    writeFileSync(join(s.l.inbox, 'request'), text(id, [SHOP], []));
    assert.equal(await s.update(['run'], { host, now: LATE }), 1);
    assert.deepEqual([answer(s.l).id, answer(s.l).code, appCalls(s), marked(s)], [id, 'busy', [], []]);
    assert.equal(readFileSync(s.l.lockFile, 'utf8'), '4243 cert issue\n');
});

test('the look with the lock held counts: an update left open, a name taken out, a CA folder changed, an app stopped meanwhile', async () => {
    const s = await ready();
    const list = join(s.l.ca, 'names.json'), before = readFileSync(inData(s, 'https.pfx'));
    // An apply that was killed after the look without the lock
    const open = '{"format":1,"command":"apply","step":"switch","from":"1.9.0","to":"1.10.0","set":null}\n';
    const late = await ask(s, [[SHOP], []], { systemctl: atLook(s, 1, () => writeFileSync(s.l.stateFile, open)) });
    assert.deepEqual([late.result, late.code, late.stopped, appCalls(s), marked(s)], ['refused', 'open', false, [], []]);
    assert.deepEqual([readFileSync(s.l.stateFile, 'utf8'), readFileSync(inData(s, 'https.pfx'))], [open, before]);
    rmSync(s.l.stateFile);

    let held = '';
    const taken = await ask(s, [[SHOP], []], {
        systemctl: atLook(s, 2, () => {
            held = readFileSync(s.l.lockFile, 'utf8');
            writeFileSync(list, JSON.stringify({ format: 1, dns: [FULL] }));
        }),
    });
    assert.deepEqual([held, taken.result, taken.code, taken.stopped, appCalls(s)], [`${process.pid} cert web\n`, 'refused', 'name', false, []]);
    assert.deepEqual([webState(s.l).failures, taken.next], [1, webState(s.l).until], 'it took the lock, so the next one waits');

    // A list that is no list: nothing is approved
    let now = new Date(LATE.getTime() + DAY);
    writeFileSync(list, '{}');
    const broken = await ask(s, [[SHOP], []], { now });
    assert.deepEqual([broken.result, broken.code, broken.stopped], ['refused', 'other', false]);
    writeFileSync(list, JSON.stringify({ format: 1, dns: [FULL, SHOP] }));

    // Stopped by a person after the last check: the third question is that of the switch
    now = new Date(now.getTime() + DAY);
    const down = await ask(s, [[SHOP], []], { now, systemctl: atLook(s, 3, () => { s.active = false; }) });
    assert.deepEqual([down.result, down.code, down.stopped, s.active, appCalls(s)], ['refused', 'stopped', false, false, []]);
    assert.deepEqual(readFileSync(inData(s, 'https.pfx')), before);
});

test('the names of the reasons: those of a certificate beside those of an update, each once', () => {
    assert.equal(new Set(CERT_CODES).size, CERT_CODES.length);
    assert.deepEqual(CERT_CODES.filter((code) => !(CODES as readonly string[]).includes(code)), ['no-ca', 'settings', 'address', 'name', 'same', 'ca-end']);
});
