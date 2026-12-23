// The parts of the Let's Encrypt client that need no authority (hosting/acme): signatures and thumbprints with the vectors
// of the RFCs, the request for a certificate, the challenges on both ports, and the times between two checks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, verify, X509Certificate, type JsonWebKeyInput } from 'node:crypto';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import { answerChallenges, challengeAnswer, chooseProtocol, endChallenge, openHttpChallenge, openTlsChallenge } from '../src/hosting/acme/challenges.ts';
import { certificateRequest, challengeCertificate, newKey as p256, temporaryCertificate } from '../src/hosting/acme/csr.ts';
import { keyAuthorization, signedBody, thumbprint } from '../src/hosting/acme/jws.ts';
import { checkInterval, DAY, endsSoon, firstRetry, retryDelay, timeSpan } from '../src/hosting/acme/schedule.ts';
import { openListeners } from '../src/hosting/listen.ts';
import { read } from '../src/tls/der.ts';
import { extensions, pem, subjectAltNames, validity } from '../src/tls/x509.ts';
import { tempFolder } from './db-helpers.ts';
import { until } from './notify-helpers.ts';

const DOMAIN = 'stock.example.org', LONG = `${'a'.repeat(60)}.example.org`;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const publicKey = (key: object) => createPublicKey({ key, format: 'jwk' } as JsonWebKeyInput);

test('the thumbprint of a key: the vector of RFC 7638, 3.1, and the P-256 key of RFC 9449', () => {
    assert.equal(thumbprint(publicKey({
        kty: 'RSA', e: 'AQAB', alg: 'RS256', kid: '2011-04-29',
        n: '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw',
    })), 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs');
    const key = publicKey({ kty: 'EC', x: 'l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs', y: '9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA', crv: 'P-256' });
    assert.equal(thumbprint(key), '0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I');
    // RFC 8555, 8.1: the token, a dot, the thumbprint
    assert.equal(keyAuthorization('evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA', key), 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA.0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I');
});

test('a signed request: ES256 over head and content, with the key itself or the address of the account', () => {
    const key = p256();
    const open = (body: string) => {
        const { protected: head, payload, signature, ...more } = JSON.parse(body) as Record<string, string>;
        assert.deepEqual(more, {});
        assert.ok(verify('sha256', Buffer.from(`${head}.${payload}`), { key: createPublicKey(key), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url')));
        return { head: JSON.parse(Buffer.from(head!, 'base64url').toString()) as Record<string, unknown>, payload: Buffer.from(payload!, 'base64url').toString() };
    };
    const at = { url: 'https://ca.example/x', nonce: 'n-1' };
    const { kty, crv, x, y } = createPublicKey(key).export({ format: 'jwk' });
    assert.deepEqual(open(signedBody(key, { ...at, kid: null }, { a: 'ä' })), { head: { alg: 'ES256', jwk: { kty, crv, x, y }, ...at }, payload: '{"a":"ä"}' });
    assert.deepEqual(open(signedBody(key, { ...at, kid: 'https://ca.example/1' }, null)), { head: { alg: 'ES256', kid: 'https://ca.example/1', ...at }, payload: '' });
});

test('the request for a certificate: openssl takes its signature and finds the name, also one too long for the subject', (t) => {
    if (spawnSync('openssl', ['version']).status !== 0) return t.skip('needs openssl');
    for (const [domain, subject] of [[DOMAIN, /Subject: CN ?= ?stock\.example\.org\n/], [LONG, /Subject: *\n/]] as const) {
        const file = join(tempFolder(t), 'request.der');
        writeFileSync(file, certificateRequest(domain, p256()));
        const { stdout, stderr, status } = spawnSync('openssl', ['req', '-inform', 'DER', '-in', file, '-noout', '-verify', '-text'], { encoding: 'utf8' });
        assert.equal(status, 0, stderr);
        assert.match(stdout + stderr, /verify OK/);
        assert.match(stdout, subject);
        assert.match(stdout, new RegExp(`X509v3 Subject Alternative Name: ?${domain === LONG ? 'critical' : ''}\\s+DNS:${domain.replaceAll('.', '\\.')}\n`));
    }
});

test('the certificates the server signs itself: a day long, for the name alone; the one of a challenge as RFC 8737 wants it', () => {
    const now = Date.parse('2026-12-23T10:00:00.500Z');
    const [own, challenge] = [temporaryCertificate(DOMAIN, now), challengeCertificate(DOMAIN, 'token.print', now)];
    for (const { key, cert } of [own, challenge, temporaryCertificate(LONG, now)]) {
        const x509 = new X509Certificate(cert);
        assert.ok(x509.checkPrivateKey(key) && x509.verify(x509.publicKey) && x509.subject === x509.issuer);
        assert.deepEqual(validity(cert), { notBefore: new Date('2026-12-23T09:00:00Z'), notAfter: new Date('2026-12-24T10:00:00Z') });
    }
    assert.equal(new X509Certificate(own.cert).subject, `CN=${DOMAIN}`);
    assert.deepEqual([own, challenge].map(({ cert }) => subjectAltNames(cert)), [{ dns: [DOMAIN], ips: [] }, { dns: [DOMAIN], ips: [] }]);
    const acme = extensions(challenge.cert).get('1.3.6.1.5.5.7.1.31')!;
    assert.equal(acme.critical, true);
    const value = read(acme.value);
    assert.deepEqual([value.tag, value.content], [4, createHash('sha256').update('token.print').digest()]);
    assert.ok(!extensions(own.cert).has('1.3.6.1.5.5.7.1.31'));
});

test('HTTP-01: only an open token is answered, any other is unknown, and without orders no address is taken', async (t) => {
    t.after(() => answerChallenges(false));
    const ask = async (path: string, method = 'GET'): Promise<string | null> => {
        const answer = challengeAnswer(method, path);
        return answer === null ? null : `${answer.status} ${answer.headers.get('content-type') ?? ''} ${await answer.text()}`;
    };
    const at = '/.well-known/acme-challenge';
    const close = openHttpChallenge('Abc-1_', 'Abc-1_.key');
    assert.equal(await ask(`${at}/Abc-1_`), null);
    answerChallenges(true);
    assert.equal(await ask(`${at}/Abc-1_`), '200 application/octet-stream Abc-1_.key');
    for (const path of [`${at}/ABC-1_`, `${at}/other`, `${at}/`, at, `${at}/Abc-1_/`, `${at}/__proto__`]) assert.equal(await ask(path), '404  ', path);
    for (const method of ['HEAD', 'POST']) assert.equal(await ask(`${at}/Abc-1_`, method), '404  ', method);
    for (const path of ['/', `${at}x`, `/x${at}/Abc-1_`]) assert.equal(await ask(path), null, path);
    close();
    assert.equal(await ask(`${at}/Abc-1_`), '404  ');
});

test('TLS-ALPN-01: only who asks for the protocol and the name gets the certificate of the challenge, and nothing else over it', async (t) => {
    const own = temporaryCertificate(DOMAIN), challenge = challengeCertificate(DOMAIN, 'token.print');
    let requests = 0;
    const listeners = await openListeners(() => (requests++, new Response('here')), {
        httpPort: 0, addresses: ['127.0.0.1'], tls: {
            port: 0, redirectPort: 0, challenges: { choose: chooseProtocol, end: endChallenge },
            certificate: { key: own.key.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', own.cert) },
        },
    }, () => {});
    t.after(async () => {
        const closed = listeners.close();
        listeners.closeAllConnections();
        await closed;
    });
    /** Which certificate came with which protocol, and what a request over it brings; ask false: none is sent. */
    const shake = (ALPNProtocols: string[] | undefined, more: ConnectionOptions = {}, ask = true): Promise<string> => new Promise((resolve) => {
        let done = false;
        const socket: TLSSocket = connect({ port: listeners.httpsPort!, host: '127.0.0.1', servername: DOMAIN, rejectUnauthorized: false, ...(ALPNProtocols && { ALPNProtocols }), ...more }, () => {
            done = true;
            const raw = socket.getPeerX509Certificate()!.raw;
            let answer = '';
            socket.setEncoding('latin1').on('data', (s: string) => (answer += s)).on('close', () =>
                resolve(`${raw.equals(challenge.cert) ? 'challenge' : raw.equals(own.cert) ? 'own' : '?'} ${socket.alpnProtocol} ${answer.split(' ')[1] ?? 'nothing'}`));
            if (ask) socket.write(`GET / HTTP/1.1\r\nHost: ${DOMAIN}\r\nConnection: close\r\n\r\n`);
        });
        // After the handshake it may be a reset, as nobody reads the request
        socket.on('error', () => { if (!done) resolve('refused'); });
    });
    const acme = ['acme-tls/1'];
    assert.equal(await shake(acme), 'refused');
    const close = openTlsChallenge(DOMAIN, challenge);
    for (const version of ['TLSv1.2', 'TLSv1.3'] as const) assert.equal(await shake(acme, { minVersion: version, maxVersion: version }), 'challenge acme-tls/1 nothing');
    // The server closes it by itself, long before its limit of 30 s for a connection without a request
    let alone = '';
    void shake(acme, {}, false).then((got) => (alone = got));
    await until(() => alone !== '');
    assert.equal(alone, 'challenge acme-tls/1 nothing');
    assert.equal(await shake(acme, { servername: DOMAIN.toUpperCase() }), 'challenge acme-tls/1 nothing');
    for (const servername of ['other.example.org', '']) {
        assert.equal(await shake(acme, { servername }), 'refused');
        assert.equal(await shake([...acme, 'http/1.1'], { servername }), 'own http/1.1 200');
    }
    assert.equal(await shake(['h2', 'http/1.1']), 'own http/1.1 200');
    assert.equal(await shake(undefined), 'own false 200');
    for (const other of [['h2'], ['acme-tls/10']]) assert.equal(await shake(other), 'refused');
    close();
    assert.equal(await shake(acme), 'refused');
    assert.equal(requests, 4);
});

test('the times: a check a day, against another authority as often as set; after errors an hour, doubled up to a day', () => {
    for (const [configured, testServer, expected] of [
        [null, false, DAY], [10_000, false, HOUR], [6 * HOUR, false, 6 * HOUR], [10_000, true, 10_000], [60 * DAY, false, 30 * DAY], [60 * DAY, true, 30 * DAY],
    ] as const) assert.equal(checkInterval(configured, testServer), expected);
    for (const [configured, testServer, expected] of [
        [null, false, HOUR], [10 * MINUTE, false, HOUR], [null, true, HOUR], [10 * MINUTE, true, 10 * MINUTE], [10_000, true, 5 * MINUTE], [3 * DAY, true, DAY],
    ] as const) assert.equal(firstRetry(configured, testServer), expected);
    for (const [failures, hours] of [[0, 1], [1, 1], [2, 2], [3, 4], [5, 16], [6, 24], [40, 24], [2 ** 31 - 1, 24]] as const)
        assert.equal(retryDelay(failures, HOUR, DAY, false), hours * HOUR, String(failures));
    for (const failures of [1, 4, 9]) assert.equal(retryDelay(failures, HOUR, DAY, true), DAY);
    // Never below 5 minutes, whatever the interval
    assert.equal(retryDelay(1, 1_000, 15_000, false), 5 * MINUTE);
    assert.equal(retryDelay(1, 1_000, 15_000, true), 5 * MINUTE);
    assert.equal(retryDelay(2, 5 * MINUTE, 15_000, false), 10 * MINUTE);
    assert.equal(retryDelay(1, 5 * MINUTE, 30 * MINUTE, true), 30 * MINUTE);
    const now = Date.now();
    for (const [days, due] of [[31, false], [30.01, false], [29.99, true], [1, true], [-1, true]] as const) assert.equal(endsSoon(new Date(now + days * DAY), now), due, String(days));
});

test('a time span as .NET writes it', () => {
    for (const [text, ms] of [['1.00:00:00', DAY], ['00:00:10', 10_000], ['6:30', 6.5 * HOUR], [' 2 ', 2 * DAY], ['1.2:3:4.5', DAY + 2 * HOUR + 3 * MINUTE + 4_500], ['00:00:00.25', 250]] as const)
        assert.equal(timeSpan(text), ms, text);
    for (const text of ['', '0', '00:00:00', '-1.00:00:00', '25:00', '0:60', '0:0:60', '1 h', '1.', '.5']) assert.equal(timeSpan(text), null, text);
});
