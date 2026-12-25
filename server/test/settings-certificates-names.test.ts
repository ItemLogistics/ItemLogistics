// What can be done on the tab "Certificates" (#103, modules/settings/certificates-names.ts): the choice of the names where and for
// whom a certificate can be asked for, the way at the server elsewhere, the authority that waits, and what the page says about how
// it ended: every code of root in both languages, and none that root does not know. The way through is tests/e2e/t-cert-names.sh.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import type { HostState } from '../src/hosting/host-state.ts';
import type { RootCertificates } from '../src/hosting/root-certificates.ts';
import type { UpdaterState } from '../src/hosting/updater.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { CERT_CODES, CERT_RESULTS, CODES } from '../src/update/web-files.ts';
import { texts, webPath } from './pages-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

type Test = Parameters<typeof settingsApp>[0];
const now = new Date(NOW), root = makeCa({ now }), next = new X509Certificate(makeCa({ now, site: 'Lab 1 next' }).cert);
const CHAIN = [new X509Certificate(issue(root, { now }).cert), new X509Certificate(root.cert)];
const NAMES = { dns: ['inventar', 'inventar.example.lan', 'shop.example.lan'], ips: ['192.168.1.10', '10.0.0.7'] };
const known = (more: Partial<RootCertificates> = {}): RootCertificates => ({ local: true, names: NAMES, caEnd: null, next: null, codes: [], ...more });
const hostOf = (more: Partial<HostState> = {}): HostState =>
    ({ ...NO_HOST, https: { mode: 'manual', chain: () => CHAIN }, ca: () => CHAIN[1]!, updates: () => 'ready', certificates: () => known(), ...more });
const page = async (t: Test, host: HostState, ask: Ask = {}): Promise<string> => (await settingsApp(t, { host }).ask('?tab=certificates', { shell: { https: true }, ...ask })).text();
const commands = (html: string): string[] => [...html.matchAll(/<code class="il-upd-cmd">([^<]*)<\/code>/g)].map((m) => m[1]!.replace('sudo itemlogistics-cert ', ''));
const HEAD = 'Names and addresses under which the app is opened';
const ISSUE = 'issue --dns &lt;name&gt;';
// The names given to `issue` are all that the certificate has, and `use` takes it: so both ways, and what each one leaves out
const AT_SERVER = ['issue', 'issue --dns &lt;name&gt; --ip &lt;address&gt;', 'use'];
const SCRIPTS = ['/js/update-notice.js', '/js/update-wait.js', '/js/settings-certificates.js'];

test('the names root has named, those of the certificate in use are chosen; the scripts come in their order', async (t) => {
    const html = await page(t, hostOf());
    const boxes = [...html.matchAll(/<input type="checkbox"[^>]* name="(dns|ips)" value="([^"]*)"( checked)? \/>/g)].map((m) => [m[1], m[2], m[3] !== undefined]);
    assert.deepEqual(boxes, [['dns', 'inventar', true], ['dns', 'inventar.example.lan', true], ['dns', 'shop.example.lan', false], ['ips', '192.168.1.10', true], ['ips', '10.0.0.7', false]]);
    // Hidden until the script knows how a request stands; no field for a name nobody approved
    assert.match(html, /<form id="cert-form" hidden>/);
    assert.ok(!/<input type="text"[^>]*name="(?:dns|ips)"/.test(html) && html.includes('id="cert-say" role="status"') && html.includes('id="certModal"'));
    assert.deepEqual(commands(html), [ISSUE]);
    const at = SCRIPTS.map((script) => html.indexOf(`${script}?v=`));
    assert.ok(at[0]! > 0 && at[0]! < at[1]! && at[1]! < at[2]!, at.join());
    const german = await page(t, hostOf(), { lang: 'de' });
    for (const part of ['Namen und Adressen, unter denen die App geöffnet wird', 'Zertifikat ausstellen', 'Ein weiterer DNS-Name wird einmal am Server ausgestellt.']) assert.ok(german.includes(part), part);
});

test('no form: the way at the server, or nothing where no updater of this server is', async (t) => {
    const far = { shell: { https: false, client: '192.0.2.7' } }, NEXT = 'After the next restart of the service, the certificate can be changed here.', FAR = 'The certificate can only be changed over HTTPS, or in a browser on the server itself.';
    const shows = async (host: HostState, ask: Ask = {}): Promise<[boolean, boolean, string[]]> => {
        const html = await page(t, host, ask);
        assert.ok(!html.includes('/js/update-wait.js') || html.includes('id="cert-form"'));
        return [html.includes('id="cert-form"'), html.includes(HEAD), commands(html)];
    };
    for (const state of ['terminal', 'restart'] as UpdaterState[]) assert.deepEqual(await shows(hostOf({ updates: () => state })), [false, true, AT_SERVER], state);
    assert.ok((await page(t, hostOf({ updates: () => 'restart' }))).includes(NEXT));
    const terminal = await page(t, hostOf({ updates: () => 'terminal' }));
    for (const text of ["Without options, the new one has the server&#39;s own names and addresses:", 'give every name and address it should have, also the ones from before:']) assert.ok(terminal.includes(text), text);
    // An updater of the release before takes updates and no such request
    assert.deepEqual(await shows(hostOf({ updates: (kind) => (kind === 'cert' ? 'terminal' : 'ready') })), [false, true, AT_SERVER]);
    assert.deepEqual(await shows(hostOf(), far), [false, true, AT_SERVER]);
    assert.ok((await page(t, hostOf(), far)).includes(FAR));
    assert.deepEqual(await shows(hostOf(), { shell: { https: false, client: '127.0.0.1' } }), [true, true, [ISSUE]], 'a browser on the server itself');
    // Nothing is known, or no name
    for (const certificates of [() => null, () => known({ names: { dns: [], ips: [] } })]) assert.deepEqual(await shows(hostOf({ certificates })), [false, true, AT_SERVER]);
    for (const state of ['dev', 'none'] as UpdaterState[]) assert.deepEqual(await shows(hostOf({ updates: () => state })), [false, false, []], state);
    // A certificate of somebody else, Let's Encrypt, a proxy, no HTTPS
    const company = Object.defineProperty(new X509Certificate(CHAIN[0]!.raw), 'issuer', { value: 'CN=Lab Issuing CA' });
    for (const more of [{ https: { mode: 'manual', chain: () => [company] } }, { https: { mode: 'letsencrypt', chain: () => CHAIN }, ca: () => null }, { app: { ...NO_HOST.app, proxy: { enabled: true, redirectToTls: false } } }] as const)
        assert.deepEqual((await shows(hostOf({ ...more, nextCa: () => next }))).slice(0, 2), [false, false]);
    for (const roles of ['Manager', 'Viewer']) assert.deepEqual(await shows(hostOf({ nextCa: () => next }), { roles }), [false, false, []], roles);
});

test('on a site run by a provider only the first admin gets the form', async (t) => {
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => delete process.env['PROFESSIONAL_SERVICES_HOSTED']);
    assert.ok((await page(t, hostOf())).includes('id="cert-form"'));
    const other = await page(t, hostOf(), { user: { id: 77, username: 'second', account: '77:1' } });
    assert.ok(!other.includes('id="cert-form"') && !other.includes(HEAD));
});

test('an authority that waits: its certificate with a code of its own, beside the one of today', async (t) => {
    const html = await page(t, hostOf({ nextCa: () => next }), { shell: { https: true, host: 'inventar:8443' } });
    assert.match(html, /<canvas id="ca-new-code"[^>]* data-address="http:\/\/inventar\/ca-new\.crt">/);
    assert.match(html, /<canvas id="ca-code"[^>]* data-address="http:\/\/inventar\/ca\.crt">/);
    assert.ok(html.includes(`<code id="ca-new-fingerprint">${next.fingerprint256}</code>`) && html.includes('href="/ca-new.crt" download="ca-new.crt"') && html.includes('ItemLogistics local CA Lab 1 next'));
    assert.deepEqual(commands(html), [ISSUE, 'rollover --activate']);
    // Also where no request can be sent, and when the file for the devices is missing
    const alone = await page(t, hostOf({ nextCa: () => next, ca: () => null, updates: () => 'terminal' }));
    assert.ok(alone.includes('ca-new-code') && alone.includes('/lib/qrcode/qrcode.js') && alone.includes('/js/settings-certificates.js') && !alone.includes('id="ca-code"'));
    assert.ok(!(await page(t, hostOf())).includes('ca-new'));
});

test('what is wrong stands at the top of the tab, also what has time for years', async (t) => {
    const html = await page(t, hostOf({ certificates: () => known({ codes: ['ca-soon', 'renew-failed'], caEnd: '2028-03-04T00:00:00.000Z' }) }));
    const first = html.indexOf('The certificate authority ends on Mar 4, 2028. Plan the change.'), second = html.indexOf('The certificate could not be renewed.');
    assert.ok(first > 0 && second > first && second < html.indexOf(CHAIN[0]!.fingerprint256));
    assert.ok(!(await page(t, hostOf())).includes('il-note-alarm'));
});

// ── How it ended, in words ───────────────────────────────────────────────

type Said = { tone: string; parts: (string | { command?: string; details?: string[] })[] };
const LAST = { id: 'a'.repeat(32), kind: 'cert', state: 'done', result: 'refused', code: null, from: null, to: null, needMb: null, freeMb: null,
    next: '2026-12-27T10:15:30.000Z', message: null, started: '2026-12-27T10:00:00.000Z', finished: '2026-12-27T10:01:00.000Z' };

function words(lang: string): (last: Record<string, unknown>) => Said {
    const window = vm.createContext({ t: texts.translator(lang), fmtUtc: (at: Date | string, format: string) => `${format} ${new Date(at).toISOString()}`, document: { getElementById: () => null } }) as { window?: unknown; certificateResult?: (last: unknown) => Said };
    window.window = window;
    for (const script of ['/js/update-notice.js', '/js/settings-certificates.js'] as const) vm.runInContext(readFileSync(webPath(script), 'utf8'), window as vm.Context);
    return (last) => JSON.parse(JSON.stringify(window.certificateResult!({ ...LAST, ...last }))) as Said;
}

test('every reason of root has its words in both languages, and there are none for one that root does not know', () => {
    const en = words('en'), de = words('de'), HEAD_TEXT = 'The certificate was not changed. The one from before is in use.';
    const ofUpdates = CERT_CODES.filter((code) => (CODES as readonly string[]).includes(code)), own = CERT_CODES.filter((code) => !ofUpdates.includes(code));
    const seen = new Set<string>();
    for (const code of CERT_CODES) {
        const [head, reason, ...rest] = en({ code }).parts, german = de({ code }).parts;
        assert.equal(head, HEAD_TEXT, code);
        assert.ok(typeof reason === 'string' && typeof german[1] === 'string' && german[1] !== reason && !/\{\d\}/.test(german[1] + reason), `${code}: a sentence in both languages`);
        const command = code === 'name' ? 'sudo itemlogistics-cert issue --dns <name>' : code === 'open' ? 'sudo itemlogistics-update status'
            : ['request', 'unknown', 'inbox', 'start', 'other'].includes(code) ? 'sudo itemlogistics-cert status' : null;
        assert.deepEqual(rest, command === null ? [] : [{ command }], code);
        if (own.includes(code)) seen.add(reason);
    }
    assert.equal(seen.size, own.length, 'a sentence of its own for each that only a certificate has');
    const source = readFileSync(webPath('/js/settings-certificates.js'), 'utf8');
    const reasons = source.slice(source.indexOf('function certificateReason'), source.indexOf('window.certificateResult'));
    assert.deepEqual([...reasons.matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]).sort(), [...own].sort());
});

test('every result of root has its words, and the sentence of root is only in the details', () => {
    const en = words('en'), de = words('de');
    for (const result of CERT_RESULTS) {
        const [head] = en({ result }).parts, [german] = de({ result }).parts;
        assert.ok(typeof head === 'string' && typeof german === 'string' && german !== head && !head.includes('could not be read'), result);
    }
    assert.deepEqual(en({ result: 'changed' }), { tone: 'success', parts: ['The new certificate is in use. The devices need nothing new.'] });
    assert.equal(en({ result: 'rolled-back', code: 'process' }).parts.length, 2);
    for (const result of [undefined, 'something-new']) assert.deepEqual(en({ result }).parts, ['The result could not be read. At the server:', { command: 'sudo itemlogistics-cert status' }]);
    assert.deepEqual(en({ code: 'something-new' }).parts, en({ code: 'other' }).parts);
    assert.deepEqual(en({ code: 'same', message: 'as it is' }).parts.at(-1), { details: [`datetime ${LAST.started} – datetime ${LAST.finished}`, 'as it is'] });
});
