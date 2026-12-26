// The certificate file of the server (hosting/certificate.ts): the forms it loads, what a client gets of it, the issuer it
// lacks, and why HTTPS stays off.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { promisify } from 'node:util';
import { hostOf } from '../src/front/start.ts';
import { certificateOf, httpsAtStart, issuerNotice, loadPfx } from '../src/hosting/certificate.ts';
import { HTTPS_OFF, type HttpsSettings } from '../src/hosting/settings.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import type { Log } from '../src/signin/store.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { pem } from '../src/tls/x509.ts';
import { tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-helpers.ts';
import { OLD_FILES, OLD_PASSWORD } from './pfx-old-forms.ts';
import { issue, makeCa, signedBy } from './tls-helpers.ts';
import { texts } from './pages-helpers.ts';

type Test = { after(fn: () => void): void };
const PASSWORD = 'Test-Only-pässword-1!';
const ca = makeCa();
const leaf = issue(ca);
const caName = /CN=(.*)/.exec(new X509Certificate(ca.cert).subject)![1]!;
const whole = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] });
const leafOnly = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [] });

function save(t: Test, content: Uint8Array): string {
    const file = join(tempFolder(t), 'https.pfx');
    writeFileSync(file, content);
    return file;
}

/** What the start makes of a data folder with this file and these settings, and what it says. */
async function atStart(t: Test, content: Uint8Array | null, own: Partial<HttpsSettings> = {}) {
    const folder = tempFolder(t);
    if (content !== null) writeFileSync(join(folder, 'https.pfx'), content);
    const lines: LogLine[] = [];
    const log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, ...fields });
    const https = await httpsAtStart({ ...HTTPS_OFF, enabled: true, port: 8443, ...own }, folder, log);
    return { https, lines, file: join(folder, 'https.pfx') };
}

test('a file with the chain of its own authority, with and without a password: nothing is missing', async (t) => {
    assert.equal((await loadPfx(save(t, whole), null)).missingIssuer, null);
    assert.equal((await loadPfx(save(t, whole), '')).missingIssuer, null);
    const locked = save(t, pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password: PASSWORD }));
    assert.equal((await loadPfx(locked, PASSWORD)).missingIssuer, null);
    // As another reader of certificate files gives them
    const parts = { key: leaf.key.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', leaf.cert) };
    assert.equal((await certificateOf(parts)).missingIssuer, caName);
    assert.equal((await certificateOf({ ...parts, cert: parts.cert + pem('CERTIFICATE', ca.cert) })).missingIssuer, null);
});

test('a file with the certificate of the server alone: served, with one warning that names the issuer', async (t) => {
    const { https, lines, file } = await atStart(t, leafOnly);
    assert.equal(https?.port, 8443);
    assert.equal(https.missingIssuer, caName);
    assert.deepEqual(lines, [{ level: 'warn', msg: 'the certificate file lacks the certificate of its issuer: some devices will refuse the connection', file, issuer: caName }]);
    // What the pages get of it
    const app: AppInfo = { version: 'dev', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: false };
    assert.deepEqual(hostOf(app, https), { app, missingIssuer: caName });
    assert.equal(hostOf(app, null).missingIssuer, null);
    assert.match(issuerNotice(texts.translator('de'), caName), new RegExp(`Zertifikat des Ausstellers ${caName} nicht`));
});

/** Trusts these too for the length of the test, as with roots of the system. */
function trust(t: Test, ...certs: Buffer[]): void {
    const before = getCACertificates('default');
    t.after(() => setDefaultCACertificates(before));
    setDefaultCACertificates([...before, ...certs.map((cert) => pem('CERTIFICATE', cert))]);
}

test('an issuer that is a root this computer trusts need not be in the file', async (t) => {
    trust(t, ca.cert);
    assert.equal((await loadPfx(save(t, leafOnly), null)).missingIssuer, null);
});

test('with an intermediate authority: its certificate has to be in the file, that of the root need not', async (t) => {
    const middle = signedBy(makeCa({ site: 'Lab 2' }), ca);
    const middleName = /CN=(.*)/.exec(new X509Certificate(middle.cert).subject)![1]!;
    const { key, cert } = issue(middle);
    const missing = async (...chain: Buffer[]): Promise<string | null> => (await loadPfx(save(t, pkcs12({ key, cert, chain })), null)).missingIssuer;
    assert.equal(await missing(middle.cert, ca.cert), null);
    assert.equal(await missing(ca.cert, middle.cert), null);
    assert.equal(await missing(middle.cert), null);
    assert.equal(await missing(), middleName);
    // The root alone does not help a client
    assert.equal(await missing(ca.cert), middleName);
    // This computer trusts the root, which an older one signed as well
    trust(t, ca.cert);
    assert.equal(await missing(middle.cert, signedBy(ca, makeCa({ site: 'Lab 0' })).cert), null);
    assert.equal(await missing(), middleName);
    // An intermediate among the roots of this computer is none that a phone has. The server sends it along by itself, but
    // not when the file has other certificates
    trust(t, middle.cert);
    assert.equal(await missing(), null);
    assert.equal(await missing(ca.cert), middleName);
});

test('a certificate that signed itself lacks no issuer, also when it may not sign others', async (t) => {
    const { key, cert } = signedBy(leaf, leaf);
    assert.equal((await loadPfx(save(t, pkcs12({ key, cert, chain: [] })), null)).missingIssuer, null);
});

test('a file that cannot be loaded turns HTTPS off with one line that names file and reason, never the password', async (t) => {
    const locked = pkcs12({ key: leaf.key, cert: leaf.cert, chain: [], password: PASSWORD });
    const other = issue(ca);
    for (const [content, certPassword, reason] of [
        [locked, 'Another-Test-Only-2!', /^the password does not fit$/], [locked, null, /^the password does not fit$/],
        [whole, PASSWORD, /^the password does not fit$/],
        [OLD_FILES.des3NoCheck, PASSWORD, /^the password does not fit$/],
        [Buffer.from('no certificate'), PASSWORD, /./], [Buffer.alloc(0), null, /./], [whole.subarray(0, 300), null, /./],
        [pkcs12({ key: other.key, cert: leaf.cert, chain: [] }), null, /./],
    ] as const) {
        const { https, lines, file } = await atStart(t, content, { certPassword });
        assert.equal(https, null);
        assert.deepEqual(lines.map((l) => [l.level, l.msg, l['file']]), [['error', 'the certificate file cannot be loaded: HTTPS is off', file]]);
        assert.match(String(lines[0]!['error']), reason);
        assert.doesNotMatch(JSON.stringify(lines), /Test-Only/);
    }
    const folder = tempFolder(t);
    mkdirSync(join(folder, 'https.pfx'));
    const levels: string[] = [];
    assert.equal(await httpsAtStart({ ...HTTPS_OFF, enabled: true }, folder, (level) => void levels.push(level)), null);
    assert.deepEqual(levels, ['error']);
});

test('after an exchange whose end nobody knows, the start takes the file the saved password fits', async (t) => {
    const locked = (password: string): Buffer => pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password });
    const [before, after] = [locked('before'), locked('after')];
    for (const [certPassword, inPlace, served, levels, left] of [
        ['before', after, before, ['warn'], ['https.pfx']], ['before', null, before, ['warn'], ['https.pfx']],
        ['after', after, after, [], ['https.pfx', 'https.pfx.old']], ['neither', after, after, ['error'], ['https.pfx', 'https.pfx.old']],
    ] as const) {
        const folder = tempFolder(t), file = join(folder, 'https.pfx'), said: string[] = [];
        if (inPlace !== null) writeFileSync(file, inPlace);
        writeFileSync(`${file}.old`, before);
        const https = await httpsAtStart({ ...HTTPS_OFF, enabled: true, certPassword }, folder, (level) => void said.push(level));
        assert.deepEqual([https !== null, readFileSync(file), said, readdirSync(folder).sort()], [certPassword !== 'neither', served, levels, left]);
    }
});

test('no HTTPS: switched off, and without a file', async (t) => {
    const said = async (content: Buffer | null, own: Partial<HttpsSettings>): Promise<string[]> => {
        const { https, lines } = await atStart(t, content, own);
        assert.equal(https, null);
        return lines.map((l) => `${l.level} ${l.msg}`);
    };
    assert.deepEqual(await said(whole, { enabled: false }), []);
    assert.deepEqual(await said(null, {}), ['warn there is no certificate file: HTTPS is off']);
});

test('files of older programs: 3DES and RC2, also without an integrity check, load with the flag of the unit', async (t) => {
    const folder = tempFolder(t);
    for (const [name, content] of Object.entries(OLD_FILES)) writeFileSync(join(folder, name), content);
    const script = `import { loadPfx } from ${JSON.stringify(new URL('../src/hosting/certificate.ts', import.meta.url).href)};
        const out = {};
        for (const [name, password] of ${JSON.stringify(Object.keys(OLD_FILES).map((name) => [name, name.endsWith('NoCheck') ? null : OLD_PASSWORD]))})
            out[name] = await loadPfx(${JSON.stringify(folder)} + '/' + name, password).then((c) => c.missingIssuer, (e) => e.message);
        console.log(JSON.stringify(out));`;
    const load = async (...flags: string[]): Promise<unknown> =>
        JSON.parse((await promisify(execFile)(process.execPath, [...flags, '--input-type=module', '-e', script])).stdout);
    assert.deepEqual(await load('--openssl-legacy-provider'), { des3: null, des3NoCheck: null, rc2: null, rc2NoCheck: null });
    const refused = 'its encryption is not supported';
    assert.deepEqual(await load(), { des3: null, des3NoCheck: null, rc2: refused, rc2NoCheck: refused });
});
