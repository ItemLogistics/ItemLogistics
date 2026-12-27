// The tab "Certificates" of the Settings page (#103, modules/settings/certificates.ts): what it says for each way the server can
// be reached, the certificate for the devices with its code and its steps, and the note of the tab "Network" about it.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { temporaryCertificate } from '../src/hosting/acme/csr.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { folderOf, type At } from './any-db.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { issue, makeCa, signedBy } from './tls-helpers.ts';

type Test = { after(fn: () => void): void };
const DAY = 86_400_000;
const now = new Date(NOW), root = makeCa({ now }), leaf = issue(root, { now });
const x509 = (cert: Buffer): X509Certificate => new X509Certificate(cert);
const CA = x509(root.cert), LEAF = x509(leaf.cert);
/** One of a company: the helpers make none with another issuer, so it only says so */
const company = Object.defineProperty(x509(leaf.cert), 'issuer', { value: 'C=DE\nO=Lab\nCN=Lab\\, \\<b\\>Issuing\\</b\\> CA' });

const local = (more: Partial<HostState> = {}): HostState => ({ ...NO_HOST, https: { mode: 'manual', chain: () => [LEAF, CA] }, ca: () => CA, ...more });
const page = async (t: Test, host: HostState, ask: Ask = {}, tab = 'certificates', before: (file: At) => void = () => {}): Promise<string> => {
    const app = settingsApp(t, { host });
    before(app.file);
    const answer = await app.ask(`?tab=${tab}`, ask);
    assert.equal(answer.status, 200);
    return answer.text();
};
/** The texts of the tab itself, one line each */
const textOf = (html: string): string => html.slice(html.indexOf('page-content')).replace(/<script[^]*?<\/script>/g, '').replace(/<[^>]*>/g, '\n').replace(/\s*\n\s*/g, '\n')
    .replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const INIT = 'sudo itemlogistics-cert init';

test('the certificate of the own authority: what is served, the one for the devices, its code and the steps', async (t) => {
    const html = await page(t, local(), { shell: { host: 'inventar:8443' } }), text = textOf(html);
    const left = Math.floor((LEAF.validToDate.getTime() - NOW) / DAY);
    assert.ok(left > 300 && text.includes(`(${left} days left)`) && text.includes(`(${Math.floor((CA.validToDate.getTime() - NOW) / DAY)} days left)`), text);
    for (const part of ['inventar, inventar.example.lan, 192.168.1.10, fd00::10', "\nthe server's own certificate authority\n", LEAF.fingerprint256, '\nCertificate for the devices\n',
        'ItemLogistics local CA Lab 1', CA.fingerprint256, 'Compare the fingerprint', 'iPhone, iPad', 'Android', 'Windows', 'macOS', 'Linux', 'The menus can have other names']) assert.ok(text.includes(part), part);
    assert.match(html, /<canvas id="ca-code"[^>]* data-address="http:\/\/inventar\/ca\.crt">/);
    assert.match(html, /<code id="ca-address">http:\/\/inventar\/ca\.crt<\/code>/);
    assert.ok(html.includes('href="/ca.crt" download="ca.crt"') && html.includes('href="/ca.pem" download="ca.pem"'));
    assert.ok(html.indexOf('/lib/qrcode/qrcode.js') > 0 && html.indexOf('/lib/qrcode/qrcode.js') < html.indexOf('/js/settings-certificates.js?v='));
    assert.ok(!html.includes(INIT) && !text.includes('is not renewed here'));
    // Opened under a name the certificate does not have
    assert.ok((await page(t, local(), { shell: { host: 'localhost:5050' } })).includes('data-address="http://192.168.1.10/ca.crt"'));
    const german = textOf(await page(t, local(), { lang: 'de' }));
    for (const part of ['eigene Zertifizierungsstelle des Servers', `(noch ${left} Tage)`, 'Zertifikat für die Geräte', 'Den Fingerabdruck auf dem Gerät mit dem hier vergleichen']) assert.ok(german.includes(part), part);
});

test('the last days of a certificate: one day, less than a day, and expired', async (t) => {
    for (const [lang, ...wanted] of [['en', '(1 day left)', '(less than a day left)', '(expired)'], ['de', '(noch 1 Tag)', '(noch weniger als ein Tag)', '(abgelaufen)']] as const)
        for (const [i, before] of [DAY + 1000, 1000, -1000].entries()) {
            const ending = Object.defineProperty(x509(leaf.cert), 'validToDate', { value: new Date(NOW + before) });
            const text = textOf(await page(t, local({ https: { mode: 'manual', chain: () => [ending] } }), { lang }));
            assert.ok(text.includes(wanted[i]!), wanted[i]);
        }
});

test('no key and no path of the server is on the page', async (t) => {
    const html = await page(t, local(), {}, 'certificates', (file) => writeFileSync(join(folderOf(file), 'https.pfx'), pkcs12({ key: leaf.key, cert: leaf.cert, chain: [root.cert] })));
    assert.ok(!/PRIVATE|https\.pfx|inventory\.db/.test(html));
});

test('a certificate of somebody else: its issuer as text, and nothing for the devices unless its root is there', async (t) => {
    const html = await page(t, local({ https: { mode: 'manual', chain: () => [company] }, ca: () => null }));
    assert.ok(html.includes('This certificate comes from Lab, &lt;b&gt;Issuing&lt;/b&gt; CA and is not renewed here.') && !html.includes('<b>Issuing'));
    assert.ok(!html.includes('ca-code') && !html.includes('/js/settings-certificates.js') && !html.includes(INIT));
    const withRoot = await page(t, local({ https: { mode: 'manual', chain: () => [company] } }));
    assert.ok(withRoot.includes('ca-code') && withRoot.includes('is not renewed here'));
});

test('Let\'s Encrypt, the certificate that is served at this moment', async (t) => {
    let chain = [LEAF, CA];
    const host = local({ https: { mode: 'letsencrypt', chain: () => chain }, ca: () => null });
    const { ask } = settingsApp(t, { host });
    const text = async (): Promise<string> => textOf(await (await ask('?tab=certificates')).text());
    assert.ok((await text()).includes(LEAF.fingerprint256));
    const other = x509(issue(root, { now }).cert);
    chain = [other, CA];
    const later = await text();
    assert.ok(later.includes(other.fingerprint256) && !later.includes(LEAF.fingerprint256));
    assert.ok(later.includes("HTTPS uses Let's Encrypt.") && !later.includes('is not renewed here') && !later.includes('Certificate for the devices'));
    // The server's own, as long as none could be ordered; the subject of one for a very long name is empty
    for (const domain of ['stock.example.test', `${'a'.repeat(60)}.example.test`]) {
        chain = [x509(temporaryCertificate(domain, NOW).cert)];
        const none = await text();
        assert.ok(none.includes(domain) && none.includes("There is no certificate from Let's Encrypt yet.") && !none.includes('the devices need nothing'), none);
    }
});

test('without HTTPS: how the server becomes its own authority, only where the tool is and none was in use', async (t) => {
    for (const [updates, there, shown] of [['ready', false, true], ['terminal', false, true], ['restart', false, true], ['none', false, false], ['dev', false, false], ['ready', true, false]] as const) {
        const html = await page(t, { ...NO_HOST, updates: () => updates }, {}, 'certificates', (file) => { if (there) writeFileSync(join(folderOf(file), 'ca.crt'), root.cert); });
        assert.ok(html.includes('HTTPS is off.') && !html.includes('ca-code'), updates);
        assert.deepEqual([...html.matchAll(/<code class="il-upd-cmd">([^<]*)<\/code>/g)].map((m) => m[1]), shown ? [INIT, 'sudo itemlogistics-cert issue', 'sudo itemlogistics-cert use'] : [], updates);
        // Whether there is one that was never used is not known to the app
        assert.equal(html.includes('if the server has such an authority already, begin with &quot;issue&quot;.'), shown);
    }
});

test('behind a proxy: one sentence, whatever else is there', async (t) => {
    const html = await page(t, local({ app: { ...NO_HOST.app, proxy: { enabled: true, redirectToTls: false } }, updates: () => 'ready' }), { lang: 'de' });
    assert.ok(html.includes('HTTPS übernimmt der Proxy vor der App. Sein Zertifikat wird dort verwaltet.'));
    assert.ok(!html.includes(LEAF.fingerprint256) && !html.includes(CA.fingerprint256) && !html.includes(INIT) && !html.includes('settings-certificates.js'));
});

test('only an admin gets the tab', async (t) => {
    for (const roles of ['Manager', 'Viewer']) {
        const html = await page(t, local(), { roles });
        assert.ok(!html.includes(LEAF.fingerprint256) && !html.includes('tab=certificates"') && !html.includes('settings-certificates.js'), roles);
    }
});

test('the tab "Network" says when the file in place is one of the own authority, whatever is served since the start', async (t) => {
    const NOTE = 'id="local-ca">This certificate comes from the server&#39;s own certificate authority.';
    const file = (cert: Buffer) => (path: At): void => writeFileSync(join(folderOf(path), 'https.pfx'), pkcs12({ key: leaf.key, cert, chain: [root.cert] }));
    const own = signedBy({ key: leaf.key, cert: leaf.cert }, { key: leaf.key, cert: leaf.cert }).cert;
    // Served as well, HTTPS off, Let's Encrypt or another certificate served: the file is the way back
    for (const https of [local().https, null, { mode: 'letsencrypt', chain: () => [company] }, { mode: 'manual', chain: () => [company] }] as const) {
        const shown = await page(t, local({ https }), {}, 'network', file(leaf.cert));
        assert.ok(shown.includes(NOTE) && shown.includes('<a href="/Settings?tab=certificates">Certificates</a>'));
        // Removed or replaced already, though the server still serves it until its restart
        assert.ok(!(await page(t, local({ https }), {}, 'network')).includes(NOTE));
        assert.ok(!(await page(t, local({ https }), {}, 'network', file(own))).includes(NOTE));
    }
});
