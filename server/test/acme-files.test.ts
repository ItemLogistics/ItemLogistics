// The files of Let's Encrypt in the data folder (hosting/acme/files.ts): where they are and what form they have, what is read of
// them, and which certificate is served.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { acmeFiles, chainOf, pickCurrent, thumbprintOf, type AcmeCertificate, type AcmeFiles } from '../src/hosting/acme/files.ts';
import { thumbprint } from '../src/hosting/acme/jws.ts';
import { loadPfx } from '../src/hosting/certificate.ts';
import { tempFolder } from './db-helpers.ts';
import { issue, makeCa, newKey, signedBy, type TestCa } from './tls-helpers.ts';

const DOMAIN = 'stock.example.lan', DAY = 86_400_000, PASSWORD = 'Test-Only-pässword-2!';
const ca = makeCa();

function certificate({ days = 90, from = 0, dns = [DOMAIN], by = ca, issuers = [ca] as readonly TestCa[] } = {}): AcmeCertificate {
    const { key, cert } = issue(by, { dns, ips: [], days, now: new Date(Date.now() + from * DAY) });
    return { key, cert: new X509Certificate(cert), issuers: issuers.map((i) => new X509Certificate(i.cert)) };
}

/** Reads and notes the files that were left out. */
function reader(files: AcmeFiles) {
    const skipped: string[] = [], messages: string[] = [];
    const skip = (file: string, error: unknown): void => {
        skipped.push(file.split('/').at(-1)!);
        messages.push((error as Error).message);
    };
    return { skipped, messages, all: () => files.certificates(skip), account: (directory: string) => files.account(new URL(directory), skip) };
}

const names = (all: readonly AcmeCertificate[]): string[] => all.map(({ cert }) => thumbprintOf(cert)).sort();

test('certificates are read with and without a password, with and without the issuer', (t) => {
    for (const [password, issuers] of [[PASSWORD, [ca]], [PASSWORD, []], [null, [ca]], [null, []]] as const) {
        const folder = tempFolder(t), saved = certificate({ issuers });
        acmeFiles(folder, password).saveCertificate(saved);
        // No password and an empty one are the same
        for (const given of password === null ? [null, ''] : [password]) {
            const { all, skipped } = reader(acmeFiles(folder, given));
            const [found, ...more] = all();
            assert.deepEqual([more, skipped], [[], []]);
            assert.ok(found!.cert.raw.equals(saved.cert.raw) && found!.cert.checkPrivateKey(found!.key));
            assert.deepEqual(found!.issuers.map((i) => i.raw), issuers.map((i) => i.cert));
            assert.equal(pickCurrent([found!], DOMAIN, Date.now()), found);
        }
    }
});

test('an account is read for its own authority only, with its key', (t) => {
    const folder = tempFolder(t), files = acmeFiles(folder, null), { account, skipped } = reader(files), key = newKey().privateKey;
    const directory = 'https://ca.example.test:14000/dir';
    assert.equal(files.saveAccount(new URL(directory), { id: 987654321, emails: ['admin@example.test'], key }), join(folder, 'accounts', 'ca.example.test:14000', 'dir', '987654321.json'));
    const found = account(directory)!;
    assert.deepEqual([found.id, found.emails, thumbprint(found.key)], [987654321, ['admin@example.test'], thumbprint(key)]);
    for (const other of ['https://ca.example.test/dir', 'https://ca.example.test:14000/other']) assert.equal(account(other), null, other);
    assert.deepEqual(skipped, []);
});

test('a saved certificate has the name of its thumbprint, the chain and the password, for the service user only', async (t) => {
    const folder = tempFolder(t), files = acmeFiles(folder, PASSWORD), saved = certificate();
    mkdirSync(join(folder, 'certs'));
    // What a power cut left
    writeFileSync(join(folder, 'certs', `${thumbprintOf(saved.cert)}.pfx.tmp`), 'half', { mode: 0o644 });
    const file = files.saveCertificate(saved);
    assert.equal(file, join(folder, 'certs', `${thumbprintOf(saved.cert)}.pfx`));
    assert.match(file, /\/[0-9A-F]{40}\.pfx$/);
    assert.deepEqual(readdirSync(join(folder, 'certs')).length, 1);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal((await loadPfx(file, PASSWORD)).missingIssuer, null);
    const [read] = reader(files).all();
    assert.deepEqual([read!.cert.raw, read!.issuers.map((i) => i.raw)], [saved.cert.raw, [ca.cert]]);
    assert.deepEqual(read!.key.export({ type: 'pkcs8', format: 'der' }), saved.key.export({ type: 'pkcs8', format: 'der' }));
});

test('files that cannot be read are left out and named, without what is in them', (t) => {
    const folder = tempFolder(t), files = acmeFiles(folder, PASSWORD), good = certificate();
    assert.deepEqual([reader(files).all(), reader(files).account('https://ca.example/dir')], [[], null]);
    files.saveCertificate(good);
    const other = certificate();
    acmeFiles(folder, 'another-Test-Only').saveCertificate(other);
    writeFileSync(join(folder, 'certs', 'DAMAGED.pfx'), Buffer.from([1, 2, 3]));
    writeFileSync(join(folder, 'certs', 'readme.txt'), 'no certificate');
    const certs = reader(files);
    assert.deepEqual(names(certs.all()), names([good]));
    assert.deepEqual(certs.skipped.sort(), ['DAMAGED.pfx', `${thumbprintOf(other.cert)}.pfx`].sort());

    const at = join(folder, 'accounts', 'ca.example', 'dir'), directory = 'https://ca.example/dir';
    mkdirSync(at, { recursive: true });
    const key = (kind: object): string => (kind as { export(o: object): Buffer }).export({ type: 'pkcs8', format: 'der' }).toString('base64');
    for (const [name, content] of [['1', '{"id":1,"privateKey":"AQID"}'], ['2', '{"id":2,"privateKey":Secret-Test-Only}'], ['3', '{"id":3,"emailAddresses":[]}'], ['4', 'null']])
        writeFileSync(join(at, `${name}.json`), content!);
    const broken = reader(files);
    assert.equal(broken.account(directory), null);
    assert.deepEqual(broken.skipped.sort(), ['1.json', '2.json', '3.json', '4.json']);
    assert.doesNotMatch(broken.messages.join(), /Secret|Test-Only/);
    writeFileSync(join(at, '5.json'), JSON.stringify({ id: 5, privateKey: key(newKey().privateKey) }));
    const found = reader(files).account(directory)!;
    assert.deepEqual([found.id, found.emails], [5, []]);
});

test('the newest account counts', (t) => {
    const files = acmeFiles(tempFolder(t), null), directory = new URL('https://ca.example:14000/a/dir');
    const [first, second] = [newKey().privateKey, newKey().privateKey];
    const file = files.saveAccount(directory, { id: 42, emails: ['admin@example.test'], key: second });
    assert.match(file, /\/accounts\/ca\.example:14000\/a\/dir\/42\.json$/);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(readFileSync(file, 'utf8'), `{"id":42,"emailAddresses":["admin@example.test"],"privateKey":"${second.export({ type: 'pkcs8', format: 'der' }).toString('base64')}"}`);
    const older = files.saveAccount(directory, { id: 99, emails: [], key: first });
    utimesSync(older, new Date(), new Date(Date.now() - 300_000));
    assert.equal(files.account(directory, assert.fail)!.id, 42);
});

test('the certificate to serve: valid now, for the name, and the one that is valid longest', () => {
    const now = Date.now();
    const older = certificate({ from: -60, days: 90 }), newer = certificate({ days: 89 }), expired = certificate({ from: -100, days: 90 });
    const early = certificate({ from: 3, days: 200 }), other = certificate({ dns: ['other.example.lan'], days: 300 });
    const all = [older, newer, expired, early, other];
    assert.equal(pickCurrent(all, DOMAIN, now), newer);
    assert.equal(pickCurrent(all, DOMAIN.toUpperCase(), now), newer);
    assert.equal(pickCurrent(all, 'third.example.lan', now), null);
    assert.equal(pickCurrent([expired, early, other], DOMAIN, now), null);
});

test('the chain goes from the certificate up, whatever the order in the file, and strangers stay out', () => {
    const middle = signedBy(makeCa({ site: 'Lab 2' }), ca), leaf = certificate({ by: middle, issuers: [] });
    const [m, root, stranger] = [middle, ca, makeCa({ site: 'Lab 3' })].map(({ cert }) => new X509Certificate(cert));
    assert.deepEqual(chainOf(leaf.cert, [root!, stranger!, m!]).map((c) => c.subject), [m!.subject, root!.subject]);
    assert.deepEqual(chainOf(leaf.cert, [root!]), []);
});
