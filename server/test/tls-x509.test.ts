// The two certificate templates of server/src/tls/x509.ts, parsed back with node:crypto's X509Certificate, the name
// rules of names.ts, and the self test's vectors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { children, read } from '../src/tls/der.ts';
import { defaultNames, dnsName, ipAddress, ipText, NameRefused } from '../src/tls/names.ts';
import { tlsSelftest, VECTORS } from '../src/tls/selftest.ts';
import { extensions, fingerprint, issuerOf, serialOf, subjectAltNames, validity } from '../src/tls/x509.ts';
import { issue, makeCa } from './tls-helpers.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-12-18T10:15:30.500Z');

test('the CA: self-signed P-256, ten years from now, a day back, its name and constraints', () => {
    const ca = makeCa({ now: NOW });
    const x = new X509Certificate(ca.cert);
    assert.equal(x.subject, 'CN=ItemLogistics local CA Lab 1 2026-12-18');
    assert.equal(x.issuer, x.subject);
    assert.equal(x.ca, true);
    assert.ok(x.verify(x.publicKey));
    assert.ok(x.checkIssued(x));
    assert.equal(x.publicKey.asymmetricKeyDetails?.namedCurve, 'prime256v1');
    assert.equal(x.validFromDate.toISOString(), '2026-12-17T10:15:30.000Z');
    assert.equal(x.validToDate.toISOString(), '2036-12-18T10:15:30.000Z');
    assert.equal(x.serialNumber.length, 32, '16 bytes');
    assert.match(x.serialNumber, /^[4-7]/, 'positive, no leading zero byte');
    assert.equal(fingerprint(ca.cert), x.fingerprint256);

    const ext = extensions(ca.cert);
    assert.deepEqual([...ext.keys()], ['2.5.29.19', '2.5.29.15', '2.5.29.14', '2.5.29.30']);
    assert.deepEqual([...ext.values()].map((e) => e.critical), [true, true, false, true]);
    assert.equal(ext.get('2.5.29.19')!.value.toString('hex'), '30060101ff020100', 'CA:TRUE, pathlen 0');
    assert.equal(ext.get('2.5.29.15')!.value.toString('hex'), '03020106', 'keyCertSign, cRLSign');
    const issuer = issuerOf(ca.cert);
    assert.deepEqual(issuer.dns, ['example.lan', 'inventar']);
    assert.deepEqual(issuer.ranges.map((r) => `${ipText(r.address)} ${ipText(r.mask)}`),
        ['10.0.0.0 255.0.0.0', '172.16.0.0 255.240.0.0', '192.168.0.0 255.255.0.0', 'fc00:: fe00::']);
    assert.equal(issuer.keyId.length, 20);
    assert.equal(extensions(makeCa({ critical: false }).cert).get('2.5.29.30')!.critical, false, 'the switch for a CA whose constraints are not critical');
    for (const site of ['', 'Lab ', ' Lab', 'a'.repeat(31), 'Lab/1', 'Läger']) assert.throws(() => makeCa({ site }), NameRefused, site);
    assert.equal(new X509Certificate(makeCa({ site: 'a'.repeat(30) }).cert).subject.length, 3 + 23 + 30 + 11);
});

test('the server certificate: names, 397 days counted from a day back, CA:FALSE, serverAuth, key ids', () => {
    const ca = makeCa({ now: NOW });
    const leaf = issue(ca, { now: NOW });
    const x = new X509Certificate(leaf.cert);
    const caX = new X509Certificate(ca.cert);
    assert.equal(x.subject, 'CN=inventar');
    assert.equal(x.issuer, caX.subject);
    assert.equal(x.subjectAltName, 'DNS:inventar, DNS:inventar.example.lan, IP Address:192.168.1.10, IP Address:FD00:0:0:0:0:0:0:10');
    assert.deepEqual(subjectAltNames(leaf.cert), { dns: ['inventar', 'inventar.example.lan'], ips: ['192.168.1.10', 'fd00::10'] });
    assert.equal(x.ca, false);
    assert.ok(x.checkIssued(caX));
    assert.ok(x.verify(caX.publicKey));
    assert.ok(!x.verify(x.publicKey), 'signed by the CA, not by itself');
    assert.ok(x.checkPrivateKey(leaf.key));
    assert.deepEqual(x.keyUsage, ['1.3.6.1.5.5.7.3.1']);
    assert.equal(x.validFromDate.toISOString(), '2026-12-17T10:15:30.000Z');
    assert.equal(x.validToDate.getTime() - x.validFromDate.getTime(), 397 * DAY - 1000, 'both ends count: 397 days in all');
    assert.equal(x.infoAccess, undefined, 'no AIA/OCSP');
    assert.equal(serialOf(leaf.cert), x.serialNumber.toLowerCase());

    const ext = extensions(leaf.cert);
    assert.deepEqual([...ext.keys()], ['2.5.29.19', '2.5.29.15', '2.5.29.37', '2.5.29.17', '2.5.29.14', '2.5.29.35']);
    assert.deepEqual([...ext.values()].map((e) => e.critical), [true, true, false, false, false, false]);
    assert.equal(ext.get('2.5.29.19')!.value.toString('hex'), '3000', 'CA:FALSE');
    assert.equal(ext.get('2.5.29.15')!.value.toString('hex'), '03020780', 'digitalSignature');
    assert.ok(!ext.has('2.5.29.31') && !ext.has('1.3.6.1.5.5.7.1.1'), 'no CRL or AIA');
    // The AKI holds the CA's SKI.
    const aki = children(read(ext.get('2.5.29.35')!.value))[0]!.content;
    assert.deepEqual(aki, issuerOf(ca.cert).keyId);

    // Only addresses: a fixed label, never the address (OpenSSL 3 would check it against the DNS constraints).
    assert.equal(new X509Certificate(issue(ca, { dns: [], ips: ['10.1.2.3'] }).cert).subject, 'CN=ItemLogistics server');
    // RFC 5280 caps a common name at 64 characters: the first name that fits, else the fixed label.
    const long = `${'a'.repeat(63)}.${'b'.repeat(16)}.example.lan`;
    assert.equal(long.length, 92);
    const both = new X509Certificate(issue(ca, { dns: [long, 'inventar'], ips: [] }).cert);
    assert.equal(both.subject, 'CN=inventar');
    assert.equal(both.subjectAltName, `DNS:${long}, DNS:inventar`, 'the long name stays in the SAN');
    assert.equal(new X509Certificate(issue(ca, { dns: [long], ips: ['10.1.2.3'] }).cert).subject, 'CN=ItemLogistics server');
    assert.equal(new X509Certificate(issue(ca, { dns: [long], ips: [] }).cert).subject, 'CN=ItemLogistics server');
    const sixtyFour = `${'c'.repeat(52)}.example.lan`;
    assert.equal(new X509Certificate(issue(ca, { dns: [sixtyFour], ips: [] }).cert).subject, `CN=${sixtyFour}`);
});

test('days: 30 to 825, and never beyond the CA', () => {
    const ca = makeCa({ now: NOW });
    for (const days of [30, 825]) {
        const v = validity(issue(ca, { days, now: NOW }).cert);
        assert.equal(v.notAfter.getTime() - v.notBefore.getTime(), days * DAY - 1000, String(days));
    }
    for (const days of [29, 826, 397.5, 0]) assert.throws(() => issue(ca, { days, now: NOW }), NameRefused, String(days));
    const late = issue(ca, { days: 397, now: new Date('2036-06-01T00:00:00Z') });
    assert.ok(late.clipped);
    assert.deepEqual(late.notAfter, issuerOf(ca.cert).notAfter);
    assert.throws(() => issue(ca, { now: new Date('2037-01-01T00:00:00Z') }), /the CA has expired/);
});

test('names outside the constraints, wildcards and bad labels are refused', () => {
    const ca = makeCa({ now: NOW });
    const refused = (dns: string[], ips: string[], pattern: RegExp) =>
        assert.throws(() => issue(ca, { dns, ips, now: NOW }), (e: Error) => e instanceof NameRefused && pattern.test(e.message), `${dns} ${ips}`);
    refused(['www.example.com'], [], /www\.example\.com lies outside the CA's names \(example\.lan, inventar\)/);
    refused(['example.lan.evil.com'], [], /outside the CA's names/);
    refused(['notexample.lan'], [], /outside the CA's names/);
    refused(['*.example.lan'], [], /wildcards are not issued/);
    refused(['in_ventar.example.lan'], [], /each label/);
    refused(['-x.example.lan'], [], /each label/);
    refused(['x..example.lan'], [], /each label/);
    refused(['example.lan.'], [], /each label/);
    refused([`${'a'.repeat(64)}.example.lan`], [], /each label/);
    refused(['192.168.1.1'], [], /an address, not a DNS name/);
    refused([], ['8.8.8.8'], /8\.8\.8\.8 lies outside the CA's ranges \(10\.0\.0\.0\/8, 172\.16\.0\.0\/12, 192\.168\.0\.0\/16, fc00::\/7\)/);
    refused([], ['172.32.0.1'], /outside the CA's ranges/);
    refused([], ['fe80::1'], /outside the CA's ranges/);
    refused([], ['127.0.0.1'], /outside the CA's ranges/);
    refused([], [], /at least one DNS name or address/);
    assert.throws(() => ipAddress('192.168.1.300'), /not an IPv4 or IPv6 address/);
    assert.throws(() => ipAddress('fe80::1%eth0'), /not an IPv4 or IPv6 address/);
    // Accepted: the suffix itself, names below it, upper case (lowered), duplicates (once), the edges of the ranges.
    const ok = issue(ca, { dns: ['Example.LAN', 'a.b.example.lan', 'inventar', 'x.inventar', 'inventar'], ips: ['10.255.255.255', '172.31.0.1', 'fdff::1'], now: NOW });
    assert.deepEqual(subjectAltNames(ok.cert), { dns: ['example.lan', 'a.b.example.lan', 'inventar', 'x.inventar'], ips: ['10.255.255.255', '172.31.0.1', 'fdff::1'] });
    assert.equal(dnsName(`${'a'.repeat(63)}.example.lan`).length, 75);
});

test('addresses as text: dotted IPv4, RFC 5952 IPv6', () => {
    for (const [text, expected] of [['10.0.0.1', '10.0.0.1'], ['fd00:0:0:0:0:0:0:10', 'fd00::10'], ['::', '::'], ['fd00:0:0:1:0:0:0:1', 'fd00:0:0:1::1'],
        ['fd00:1:2:3:4:5:6:7', 'fd00:1:2:3:4:5:6:7'], ['fd00::1:0:0:1', 'fd00::1:0:0:1'], ['::ffff:10.0.0.1', '::ffff:a00:1']] as const) {
        assert.equal(ipText(ipAddress(text)), expected, text);
    }
});

test('the server\'s own names: short name, full name from /etc/hosts, private addresses outside bridges', () => {
    const d = defaultNames({
        hostname: 'Inventar',
        hosts: '127.0.0.1 localhost\n127.0.1.1 inventar.lager.example inventar # the server\n',
        interfaces: {
            lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
            eth0: [{ address: '192.168.10.5', family: 'IPv4', internal: false }, { address: 'fe80::1%eth0', family: 'IPv6', internal: false },
                { address: 'fd12::5', family: 'IPv6', internal: false }, { address: '192.168.10.5', family: 'IPv4', internal: false }],
            eth1: [{ address: '203.0.113.7', family: 'IPv4', internal: false }],
            docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
        },
    });
    assert.equal(d.shortName, 'inventar');
    assert.equal(d.fqdn, 'inventar.lager.example');
    assert.deepEqual(d.addresses, ['192.168.10.5', 'fd12::5']);
    assert.deepEqual(d.skipped, ['fe80::1 (eth0: outside the private ranges)', '203.0.113.7 (eth1: outside the private ranges)',
        '172.17.0.1 (docker0: a container or VM bridge)']);
    const bare = defaultNames({ hostname: 'bad_name', hosts: null, interfaces: {} });
    assert.equal(bare.shortName, null);
    assert.deepEqual(bare.skipped, ['host name "bad_name" (not a valid DNS label)']);
    assert.equal(defaultNames({ hostname: 'srv.site.lan', hosts: null, interfaces: {} }).fqdn, 'srv.site.lan');
});

test('the self test\'s vectors pass, and a changed template would change them', () => {
    assert.deepEqual(tlsSelftest(), ['certificate templates (known DER, parsed back, names outside refused)', 'PKCS#12 loads in node:tls']);
    assert.match(VECTORS.caTbs, /^[0-9a-f]{64}$/);
    assert.notEqual(VECTORS.caTbs, VECTORS.serverTbs);
});
