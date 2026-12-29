// What root wrote about the certificates (#103, src/hosting/root-certificates.ts), read from the file the real tool writes, and what
// the app makes of it: /ca-new.crt while an authority waits, and the sentences about what is wrong (modules/updates/cert-notice.ts).
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Hono } from 'hono';
import { registerCaFiles } from '../src/hosting/ca-routes.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { certificatesHere, rootCertificates, type RootCertificates } from '../src/hosting/root-certificates.ts';
import type { UpdaterState } from '../src/hosting/updater.ts';
import { dashboardPage } from '../src/modules/dashboard/view/page.ts';
import type { DashboardSummary } from '../src/modules/dashboard/summary.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { certificateWarnings } from '../src/modules/updates/cert-notice.ts';
import { WARNING_CODES, type CertCode } from '../src/update/cert-warnings.ts';
import { MAX_STATUS } from '../src/update/web-files.ts';
import { tempFolder } from './db-helpers.ts';
import { cert, FULL, IP, IP6, ready, SHOP, SHORT } from './cert-request-helpers.ts';
import { context } from './pages-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const DAY = 86_400_000;
const x509 = (cert: Buffer): X509Certificate => new X509Certificate(cert);
const root = makeCa({ now: new Date(NOW) }), leaf = issue(root, { now: new Date(NOW) });

test('from the file of the real tool: the names, the authority that waits, and when it no longer does', async () => {
    const s = await ready(), known = rootCertificates(s.l.statusFile);
    const before = known()!;
    assert.deepEqual([before.local, before.next, before.codes], [true, null, []]);
    assert.deepEqual([[...before.names.dns].sort(), [...before.names.ips].sort()], [[FULL, SHOP, SHORT].sort(), [IP, IP6].sort()]);
    assert.equal(before.caEnd, JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.details.ca.notAfter);
    assert.equal(known(), before, 'read once while it is the same file');

    await cert(s, 'rollover');
    const { next } = known()!;
    assert.ok(next?.ca === true && next.fingerprint256 === JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.details.next.fingerprint, 'seen without a restart');
    await cert(s, 'rollover', '--activate', '--port', String(s.httpsPort));
    assert.equal(known()!.next, null);
    assert.equal(known()!.local, true);
});

const DETAILS = { issuer: 'local', names: { dns: ['inventar'], ips: ['fd00::10'] }, ca: { notAfter: '2030-01-02T03:04:05.000Z' }, next: { pem: x509(root.cert).toString() }, codes: ['ca-soon'] };

test('a file that is missing, broken, of an older updater or no file of its own says nothing', (t) => {
    const dir = tempFolder(t), file = join(dir, 'status.json'), known = rootCertificates(file);
    const read = (text: string): RootCertificates | null => { writeFileSync(file, text); return known(); };
    const having = (details: unknown): string => JSON.stringify({ command: 'apply', certificates: { checked: 'x', served: 'x', warnings: [], details } });
    assert.equal(known(), null);
    for (const text of ['', '{', 'null', '[]', '7', '{}', '{"certificates":null}', '{"certificates":{"served":"x","warnings":[]}}', having(null), having('x')]) assert.equal(read(text), null, text);
    assert.equal(read(having(DETAILS))!.next!.fingerprint256, x509(root.cert).fingerprint256);
    assert.deepEqual({ ...read(having(DETAILS)), next: null }, { local: true, names: DETAILS.names, caEnd: DETAILS.ca.notAfter, next: null, codes: ['ca-soon'] });
    // Field by field: what is not as it should be is left out
    const NOTHING = { local: false, names: { dns: [], ips: [] }, caEnd: null, next: null, codes: [] };
    for (const details of [{}, { issuer: 7, names: 'x', ca: 'x', next: 'x', codes: 'leaf-soon' }, { issuer: 'other', names: { dns: [1, null, '<b>', 'A', ' '], ips: {} }, ca: { notAfter: 'soon' }, next: { pem: 'x' }, codes: ['new-one', 1] },
        // A certificate that is none of an authority is not given to devices
        { next: { pem: x509(leaf.cert).toString() } }]) assert.deepEqual(read(having(details)), NOTHING, JSON.stringify(details));
    assert.equal(read(having(DETAILS) + ' '.repeat(MAX_STATUS)), null, 'too large');
    writeFileSync(join(dir, 'other.json'), having(DETAILS));
    unlinkSync(file);
    symlinkSync('other.json', file);
    assert.equal(known(), null, 'a link is not followed');
});

test('/ca-new.crt: the certificate of the authority that waits, as DER and never kept; 404 without one', async () => {
    let next: X509Certificate | null = x509(root.cert);
    const app = new Hono();
    registerCaFiles(app, { ...NO_HOST, nextCa: () => next });
    const answer = await app.request('/ca-new.crt');
    assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control')], [200, 'application/x-x509-ca-cert', 'no-store']);
    assert.deepEqual(Buffer.from(await answer.arrayBuffer()), root.cert);
    next = null;
    const none = await app.request('/ca-new.crt');
    assert.deepEqual([none.status, none.headers.get('cache-control'), await none.text()], [404, 'no-store', '']);
    const nowhere = new Hono();
    registerCaFiles(nowhere, NO_HOST);
    assert.equal((await nowhere.request('/ca-new.crt')).status, 404);
});

test('what a server takes from it: no authority that waits without HTTPS or behind a proxy, and nothing without an updater of its own', async (t) => {
    const file = join(tempFolder(t), 'status.json'), chain = [x509(leaf.cert)], https = { mode: 'manual', chain: () => chain } as const;
    writeFileSync(file, JSON.stringify({ certificates: { details: DETAILS } }));
    let state: UpdaterState = 'ready';
    const given = async (served: HostState['https']): Promise<[number, boolean]> => {
        const app = new Hono(), here = certificatesHere(file, () => state, served ?? null);
        registerCaFiles(app, { ...NO_HOST, https: served, ...here });
        return [(await app.request('/ca-new.crt')).status, here.certificates() !== null];
    };
    for (state of ['ready', 'restart', 'terminal'] as const) {
        assert.deepEqual(await given(https), [200, true], state);
        // null is what the server has with HTTPS off, and behind a proxy, which has the certificate (front/start.ts)
        assert.deepEqual(await given(null), [404, true], state);
    }
    for (state of ['dev', 'none'] as const) for (const served of [https, null]) assert.deepEqual(await given(served), [404, false], state);
});

// ── What there is to warn about ──────────────────────────────────────────

const CA_END = '2027-03-04T05:06:07.000Z';
const byRoot = (...codes: CertCode[]): RootCertificates => ({ local: true, names: { dns: [], ips: [] }, caEnd: CA_END, next: null, codes });
/** Served with a certificate from a file of the own authority, until this many days from now */
const serving = (days: number, more: Partial<HostState> = {}): HostState => {
    const chain = [x509(issue(root, { now: new Date(NOW), days: 397 }).cert)];
    Object.defineProperty(chain[0], 'validToDate', { value: new Date(NOW + days * DAY) });
    return { ...NO_HOST, https: { mode: 'manual', chain: () => chain }, ...more };
};
const say = (host: HostState, all = false, lang = 'en'): string[] => certificateWarnings(context({ user: {}, lang }).texts, host, NOW, all);

test('each code of root has a sentence in both languages, and ca-soon only the tab', () => {
    const seen = new Set<string>();
    for (const code of WARNING_CODES) {
        // The app counts the days of the certificate itself, from the one it serves
        const host = serving({ 'leaf-ended': -1, 'leaf-soon': 10 }[code as string] ?? 300, { certificates: () => byRoot(code) });
        const [text, ...more] = say(host, true), [german] = say(host, true, 'de');
        assert.ok(text !== undefined && more.length === 0 && german !== undefined && german !== text && !/\{\d\}/.test(text + german), `${code}: ${text} ${german}`);
        assert.deepEqual(say(host), code === 'ca-soon' ? [] : [text], `${code} on the overview`);
        seen.add(text);
    }
    assert.equal(seen.size, WARNING_CODES.length - 1, 'the two about the coming end of the authority say the same');
    assert.deepEqual(say(serving(300, { certificates: () => byRoot('ca-due') })), ['The certificate authority ends on Mar 4, 2027. Plan the change.']);
    assert.deepEqual(say(serving(300, { certificates: () => ({ ...byRoot('ca-due', 'renew-failed'), caEnd: null }) })), ['The certificate could not be renewed.'], 'no sentence without its day');
});

test('the days of any certificate from a file are counted here, also without an updater', () => {
    const company = (days: number): HostState => {
        const host = serving(days);
        Object.defineProperty(host.https!.chain()[0], 'issuer', { value: 'CN=Lab Issuing CA' });
        return host;
    };
    for (const kind of [serving, company]) {
        assert.deepEqual([say(kind(30)), say(kind(31), true)], [[], []]);
        assert.match(say(kind(29.9))[0]!, /^The app's certificate ends on [A-Z][a-z]{2} \d+, \d{4}\.$/);
        assert.equal(say(kind(0.1)).length, 1);
        assert.deepEqual(say(kind(-0.1)), ["The app's certificate has ended. Devices show a warning."]);
    }
    // What root says about its own authority is not about this one, nor is what it said of a certificate that is no longer served
    assert.deepEqual(say({ ...company(300), certificates: () => byRoot('renew-failed', 'ca-ended', 'leaf-soon') }, true), []);
    assert.deepEqual(say({ ...serving(300), certificates: () => ({ ...byRoot('renew-failed'), local: false }) }, true), []);
    assert.deepEqual(say({ ...serving(300), certificates: () => byRoot('leaf-ended', 'leaf-soon') }, true), []);
});

test('nothing without HTTPS, behind a proxy or with Let\'s Encrypt', () => {
    const bad = serving(-1, { certificates: () => byRoot(...WARNING_CODES) });
    assert.ok(say(bad).length > 3);
    for (const host of [{ ...bad, https: null }, { ...bad, app: { ...bad.app, proxy: { enabled: true, redirectToTls: false } } }, { ...bad, https: { ...bad.https!, mode: 'letsencrypt' as const } }, NO_HOST])
        assert.deepEqual(say(host, true), []);
});

test('the overview shows the sentences with the way to the tab, and nothing without one', () => {
    const none = { count: 0, rows: [] };
    const summary = { totalItems: 9, totalQuantity: 0, checkedOutCount: 0, inCheckCount: 0, settledCount: 0, installedCount: 0, setAsideCount: 0, orders: none, software: none, overdue: none, inCheck: none, expiring: none,
        maintenance: none, lowStock: none, otherOut: none, lost: none, items: { free: 0, out: 0, lost: 0 }, activity: [] } as DashboardSummary;
    const page = (warnings: readonly string[]): string => dashboardPage(context({ user: {} }), summary, '2026-12-27', null, warnings).toString();
    const shown = page(['One <b>.', 'Two.']);
    assert.match(shown, /id="certificate-notice">\s*<div>\s*<p>One &lt;b&gt;\.<\/p>\s*<p>Two\.<\/p>\s*<\/div>\s*<a href="\/Settings\?tab=certificates">Certificates<\/a>/);
    assert.ok(!page([]).includes('certificate-notice'));
});
