// The certificate for the devices (#103, src/hosting/ca-file.ts and ca-routes.ts): when /ca.crt and /ca.pem answer and when not,
// that only a certificate leaves the file, and the address of the QR code. The starts of the server with it: hosting-https.test.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Hono } from 'hono';
import { caAddress, caForDevices, certNames, fileOfLocalCa, fromLocalCa, type ServedHttps } from '../src/hosting/ca-file.ts';
import { registerCaFiles } from '../src/hosting/ca-routes.ts';
import { commonName } from '../src/hosting/certificate.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { pem } from '../src/tls/x509.ts';
import { tempFolder } from './db-helpers.ts';
import { issue, makeCa, signedBy, type TestCa } from './tls-helpers.ts';

const root = makeCa(), leaf = issue(root), other = makeCa({ site: 'Lab 2' });
const x509 = (cert: Buffer): X509Certificate => new X509Certificate(cert);
const serves = (...certs: Buffer[]): ServedHttps => {
    const chain = certs.map(x509);
    return { mode: 'manual', chain: () => chain };
};

/** A data folder with this ca.crt, and what the routes answer there */
function folder(t: { after(fn: () => void): void }, content: Uint8Array | string | null, https: ServedHttps | null = serves(leaf.cert, root.cert)) {
    const dir = tempFolder(t), file = join(dir, 'ca.crt');
    if (content !== null) writeFileSync(file, content);
    const app = new Hono();
    registerCaFiles(app, { ...NO_HOST, https, ca: caForDevices(dir, https) });
    const get = async (path = '/ca.crt'): Promise<Response> => app.request(path);
    /** The certificate that is given out, or the status */
    const given = async (): Promise<Buffer | number> => {
        const answer = await get();
        return answer.status === 200 ? Buffer.from(await answer.arrayBuffer()) : answer.status;
    };
    return { dir, file, get, given };
}

test('the certificate as DER and as PEM, each with its type, never kept, and without a name for a download', async (t) => {
    const { get, given } = folder(t, root.cert);
    assert.deepEqual(await given(), root.cert);
    for (const [path, type] of [['/ca.crt', 'application/x-x509-ca-cert'], ['/ca.pem', 'application/x-pem-file']] as const) {
        const answer = await get(path);
        assert.deepEqual([answer.status, ...['content-type', 'cache-control', 'content-disposition'].map((name) => answer.headers.get(name))], [200, type, 'no-store', null]);
    }
    const text = await (await get('/ca.pem')).text();
    assert.match(text, /^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+\n-----END CERTIFICATE-----\n$/);
    assert.deepEqual(Buffer.from(x509(Buffer.from(text)).raw), root.cert);
});

test('404 without a usable file, always as an empty answer that is not kept', async (t) => {
    const missing = folder(t, null);
    const answer = await missing.get('/ca.pem');
    assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control'), await answer.text()], [404, null, 'no-store', '']);
    assert.equal(await missing.given(), 404);
    for (const content of ['', 'no certificate', root.cert.subarray(0, 200), Buffer.concat([root.cert, Buffer.alloc(65_537 - root.cert.length)])])
        assert.equal(await folder(t, content).given(), 404);
    // The largest file that is read
    assert.deepEqual(await folder(t, Buffer.concat([root.cert, Buffer.alloc(65_536 - root.cert.length)])).given(), root.cert);
    // The certificate of a server that signed itself is none of an authority
    const own = signedBy({ key: leaf.key, cert: leaf.cert }, { key: leaf.key, cert: leaf.cert }).cert;
    assert.equal(await folder(t, own, serves(own)).given(), 404);
});

test('404 for a link, a folder and a pipe in the place of the file', async (t) => {
    const linked = folder(t, null);
    writeFileSync(join(linked.dir, 'real.crt'), root.cert);
    symlinkSync('real.crt', linked.file);
    assert.equal(await linked.given(), 404);
    const nested = folder(t, null);
    mkdirSync(nested.file);
    assert.equal(await nested.given(), 404);
    const piped = folder(t, null);
    execFileSync('mkfifo', [piped.file]);
    assert.equal(await piped.given(), 404);
});

test('404 while HTTPS is off or a proxy has it, and when the authority did not issue what is served', async (t) => {
    assert.equal(await folder(t, root.cert, null).given(), 404);
    assert.equal(await folder(t, other.cert).given(), 404);
    assert.equal(await folder(t, root.cert, serves()).given(), 404);
    // One that only stands in the file beside the certificate issued nothing of it
    assert.equal(await folder(t, other.cert, serves(leaf.cert, root.cert, other.cert)).given(), 404);
    // The same name, but another key
    const twin = makeCa({ now: new Date() });
    assert.equal(x509(twin.cert).subject, x509(root.cert).subject);
    assert.equal(await folder(t, twin.cert).given(), 404);
});

test('an authority above the issuer is found through the certificates that are sent along, and only through them', async (t) => {
    const between: TestCa = signedBy(makeCa({ site: 'between' }), other), below = issue(between);
    assert.deepEqual(await folder(t, other.cert, serves(below.cert, between.cert)).given(), other.cert);
    assert.deepEqual(await folder(t, other.cert, serves(below.cert, root.cert, between.cert, other.cert)).given(), other.cert);
    assert.deepEqual(await folder(t, between.cert, serves(below.cert, between.cert)).given(), between.cert);
    assert.equal(await folder(t, other.cert, serves(below.cert)).given(), 404);
});

test('two authorities after a change: only the one of the certificate in use, seen at the next request', async (t) => {
    const second = makeCa({ site: 'Lab 1 next' }), next = issue(second);
    let chain = [x509(leaf.cert), x509(root.cert)];
    const { file, given } = folder(t, root.cert, { mode: 'manual', chain: () => chain });
    assert.deepEqual(await given(), root.cert);
    chain = [x509(next.cert), x509(second.cert)];
    assert.equal(await given(), 404, 'the old one with the new certificate');
    writeFileSync(`${file}.new`, second.cert);
    renameSync(`${file}.new`, file);
    assert.deepEqual(await given(), second.cert);
    rmSync(file);
    assert.equal(await given(), 404);
});

test('only the certificate leaves the file, not what else is in it', async (t) => {
    const SECRET = 'Test-Only-behind-the-certificate';
    const behind = folder(t, Buffer.concat([root.cert, Buffer.from(SECRET)]));
    assert.deepEqual(await behind.given(), root.cert);
    const key = root.key.export({ type: 'pkcs8', format: 'pem' }) as string;
    for (const content of [key + pem('CERTIFICATE', root.cert), pem('CERTIFICATE', root.cert) + key]) {
        const mixed = folder(t, content);
        assert.deepEqual(await mixed.given(), root.cert);
        const text = await (await mixed.get('/ca.pem')).text();
        assert.ok(!text.includes('PRIVATE') && text.match(/-----BEGIN/g)?.length === 1);
    }
    // The key alone, and the file with both that the server itself reads
    assert.equal(await folder(t, key).given(), 404);
    assert.equal(await folder(t, pkcs12({ key: leaf.key, cert: leaf.cert, chain: [root.cert] })).given(), 404);
});

test('the names of a certificate, and whether the authority is one of itemlogistics-cert', () => {
    const cert = x509(leaf.cert);
    assert.deepEqual(certNames(cert), ['inventar', 'inventar.example.lan', '192.168.1.10', 'fd00::10']);
    assert.deepEqual(certNames(x509(root.cert)), [commonName(x509(root.cert).subject)]);
    assert.match(commonName(cert.issuer), /^ItemLogistics local CA Lab 1 \d{4}-\d\d-\d\d$/);
    assert.ok(fromLocalCa(cert));
    assert.equal(commonName('C=DE\nO=Lab'), 'C=DE, O=Lab');
});

test('the name of an authority as a device shows it, without the backslashes Node writes', (t) => {
    const dir = tempFolder(t);
    for (const name of ['Müller, Sohn <IT> "CA"', '#1; A+B', ' Lab ', 'Lab']) {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-utf8', '-days', '2', '-subj', `/O=Lab, Inc./CN=${name.replace('+', '\\+')}`,
            '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
        assert.equal(commonName(x509(readFileSync(join(dir, 'cert'))).subject), name);
    }
    // A control character stays visible
    assert.equal(commonName('CN=a\\09b\\\\c'), 'a\\09b\\c');
});

test('whether the file in place is one of the own authority: by its certificates, whatever is served', (t) => {
    const dir = tempFolder(t), file = join(dir, 'https.pfx');
    assert.equal(fileOfLocalCa(dir), false);
    const own = signedBy({ key: leaf.key, cert: leaf.cert }, { key: leaf.key, cert: leaf.cert }).cert;
    for (const [content, local] of [[pkcs12({ key: leaf.key, cert: leaf.cert, chain: [root.cert] }), true], [pkcs12({ key: leaf.key, cert: leaf.cert, chain: [] }), true],
        [pkcs12({ key: leaf.key, cert: own, chain: [root.cert] }), false], ['no certificate', false], ['', false]] as const) {
        writeFileSync(file, content);
        assert.equal(fileOfLocalCa(dir), local);
    }
});

test('the address of the file: port 80 of the name in use, if the certificate has it, else its first address, else its first name', (t) => {
    const cert = x509(leaf.cert);
    for (const [site, host] of [['inventar', 'inventar'], ['Inventar.Example.LAN:8443', 'inventar.example.lan'], ['192.168.1.10:5050', '192.168.1.10'],
        ['[fd00::10]:443', '[fd00::10]'], ['[fd00:0::0010]', '[fd00:0::0010]'], ['localhost:5050', '192.168.1.10'], ['10.0.0.1', '192.168.1.10'], ['', '192.168.1.10'],
        ['inventar.evil', '192.168.1.10']] as const) assert.equal(caAddress(cert, site), `http://${host}/ca.crt`, site);
    const of = (dns: string[], ips: string[]): X509Certificate => x509(issue(root, { dns, ips }).cert);
    assert.equal(caAddress(of(['inventar'], ['fd00::10']), 'x'), 'http://[fd00::10]/ca.crt');
    assert.equal(caAddress(of(['b.example.lan', 'inventar'], []), 'x'), 'http://b.example.lan/ca.crt');
    // What leads each device to itself is passed over, also when the browser is on the server
    const dir = tempFolder(t);
    // itemlogistics-cert issues none for such names, but one of a company may have them
    const company = (names: string): X509Certificate => {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=app', '-addext', `subjectAltName=${names}`,
            '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' });
        return x509(readFileSync(join(dir, 'cert')));
    };
    const both = company('DNS:localhost,DNS:app.localhost,IP:127.0.0.1,IP:::1,DNS:lager.example,IP:192.168.1.5');
    for (const site of ['localhost:5050', '127.0.0.1', '[::1]:443', 'x']) assert.equal(caAddress(both, site), 'http://192.168.1.5/ca.crt', site);
    assert.equal(caAddress(company('DNS:localhost,DNS:inventar,IP:127.0.0.1'), 'localhost'), 'http://inventar/ca.crt');
    assert.equal(caAddress(company('DNS:localhost,IP:127.0.0.1'), 'localhost'), null);
    // The name of an authority is none of a server
    assert.equal(caAddress(x509(root.cert), 'x'), null);
});
