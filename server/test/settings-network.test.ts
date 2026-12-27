// The tab "Network" of the Settings page (#65 step 11, modules/settings/network*.ts): its pages against what the contract test
// recorded, as installed and behind a reverse proxy. Then its forms: what each saves and
// leaves alone, the check of a certificate file with its password, and what may not be in a page, an answer or the log.
// Runs on both databases: a COMMIT that fails is made in the way of each
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { HostState } from '../src/hosting/host-state.ts';
import { CERT_MAX_BYTES } from '../src/hosting/cert-file.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { LOGIN_PATH } from '../src/signin/pages/login.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { alter, type At, folderOf, openDb, POSTGRES } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { rows, setting } from './notify-helpers.ts';
import { fingerprintLib } from './pages-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { sentAgo } from './step7-helpers.ts';
import { issue, makeCa, signedBy } from './tls-helpers.ts';

type Values = Readonly<Record<string, string | null>>;

const TAB = '?tab=network', AREA = 'writes-settings-network';
const host = (app: Partial<AppInfo>, more: Partial<HostState> = {}): HostState => ({ ...NO_HOST, app: { ...NO_HOST.app, ...app }, ...more });
const PROXY = host({ proxy: { enabled: true, redirectToTls: false } });
const fragment = (id: string): string[] => readFileSync(new URL(`../../tests/contract/expected/fragments/${id}.txt`, import.meta.url), 'utf8').trimEnd().split('\n');
/** The content of a page as the records have it, one line for each tag and text */
const linesOf = (page: string): string[] => fingerprintLib.fingerprint(page).parts.find(({ dir }) => dir === 'fragments')!.lines;
const saved = (file: At): Values => Object.fromEntries(rows(file, 'SELECT Key, Value FROM AppSettings ORDER BY Id')
    .filter((row) => String(row['Key']).startsWith('https.'))
    .map((row) => [String(row['Key']), row['Value'] as string | null]));
const said = (res: Response): [string, string] => {
    assert.equal(res.status, 302);
    const query = new URL(res.headers.get('location')!, 'http://x').searchParams;
    assert.equal(query.get('tab'), 'network');
    return query.has('error') ? ['error', query.get('error')!] : ['success', query.get('success')!];
};

const LETS = {
    'https.mode': 'letsencrypt', 'https.enabled': 'true', 'https.port': '443', 'https.domain': 'inventory.example.test',
    'https.letsencrypt.email': 'admin@example.test', 'https.letsencrypt.tos': 'true',
};
const PASSWORD = 'contract-cert-password';
const MANUAL = { 'https.mode': 'manual', 'https.enabled': 'true', 'https.port': '443', 'https.domain': 'inventory.example.test', 'https.cert.password': PASSWORD };

const ca = makeCa(), leaf = issue(ca);
const pfx = (password: string): Buffer => pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password });
/** As the one of the records: no local CA issued it, else the page would say so (settings-certificates.test.ts) */
const selfSigned = pkcs12({ key: leaf.key, cert: signedBy(leaf, leaf).cert, chain: [], password: PASSWORD });

/**
 * Makes the COMMIT of each change of the settings fail as when the database is busy, but not what comes before it: the certificate is exchanged by
 * then, and has to come back. The function it gives ends that.
 */
function commitsFail(t: { after(fn: () => void): void }, file: At): () => void {
    if (POSTGRES) {
        alter(file, '', `CREATE FUNCTION "Busy"() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN RAISE EXCEPTION USING MESSAGE = 'busy', ERRCODE = '55P03'; END $x$;
            CREATE CONSTRAINT TRIGGER "Busy" AFTER INSERT OR UPDATE ON "AppSettings" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "Busy"()`);
        return () => alter(file, '', 'DROP FUNCTION "Busy"() CASCADE');
    }
    // Without WAL a reader keeps a write from its COMMIT, not from its BEGIN
    const reader = openDb(file);
    t.after(() => reader.close());
    reader.prepare('PRAGMA journal_mode = DELETE').get();
    reader.prepare('BEGIN').run();
    reader.prepare('SELECT count(*) FROM AppSettings').get();
    return () => void reader.prepare('COMMIT').run();
}

/** The page's app with these settings, and with a certificate file */
function network(t: { after(fn: () => void): void }, { values = {}, cert = null, host: state }: { values?: Values; cert?: Buffer | null; host?: HostState } = {}) {
    const app = settingsApp(t, state === undefined ? {} : { host: state });
    for (const [key, value] of Object.entries(values)) setting(app.file, key, value);
    const path = join(folderOf(app.file), 'https.pfx');
    if (cert !== null) writeFileSync(path, cert);
    const page = async (ask: Ask = {}): Promise<string> => {
        const res = await app.ask(TAB, { shell: { returnUrl: '%2FSettings%3Ftab%3Dnetwork' }, ...ask });
        assert.equal(res.status, 200);
        return res.text();
    };
    const post = (handler: string, form: Record<string, string>, ask: Ask = {}): Promise<Response> => app.ask(`?handler=${handler}`, { form, ...ask });
    /** SaveHttps with a file, as the browser sends the form */
    const send = (file: Uint8Array | null, form: Record<string, string> = {}, ask: Ask = {}): Promise<Response> => {
        const body = new FormData();
        for (const [name, value] of Object.entries(form)) body.set(name, value);
        body.set('certFile', new File(file === null ? [] : [Uint8Array.from(file)], file === null ? '' : 'my site.pfx', { type: 'application/x-pkcs12' }));
        return app.ask('?handler=SaveHttps', { body, ...ask });
    };
    return { ...app, path, page, post, send };
}

test('the page as installed equals the recorded one', async (t) => {
    const cases: [string, 'en' | 'de', Values, boolean?][] = [
        ['network', 'en', {}], ['network-de', 'de', {}], ['network-lets-encrypt', 'en', LETS],
        ['network-lets-encrypt-off', 'en', { ...LETS, 'https.enabled': 'false', 'https.letsencrypt.tos': 'false' }],
        ['network-certificate', 'en', MANUAL, true], ['network-certificate-de', 'de', MANUAL, true],
        ['network-certificate-off', 'en', { ...MANUAL, 'https.enabled': 'false', 'https.domain': null }, true],
    ];
    for (const [name, lang, values, cert] of cases) {
        const key = `${name}|admin|${lang}`;
        const { page } = network(t, { values, cert: cert === true ? selfSigned : null });
        assert.deepEqual(linesOf(await page({ lang })), fragment(recorded(AREA, key).fingerprint!.body), key);
    }
});

test('behind a reverse proxy the page is the recorded one, and no form saves anything', async (t) => {
    const { page, post, send, file, path } = network(t, { host: PROXY, values: MANUAL });
    for (const lang of ['en', 'de']) {
        const got = linesOf(await page({ lang }));
        const want = fragment(recorded('fingerprints', `settings-network|admin|${lang}`).fingerprint!.body);
        const port = got.indexOf('"5050"');
        assert.ok(port > 0, 'the port it listens on');
        assert.deepEqual(got.with(port, '"<port>"'), want.map((line) => (/^"(?:<port>|\d+)"$/.test(line) ? '"<port>"' : line)), lang);
    }
    assert.match(await network(t, { host: host({ proxy: { enabled: true, redirectToTls: true }, httpPort: 8080 }) }).page(), />8080 <[^]*Redirect to TLS<\/dt>\s*<dd>Enabled</);
    const before = saved(file);
    const refused = ['error', 'Network settings are disabled when in a hosted environment. The reverse proxy owns the public address and TLS.'];
    for (const handler of ['SaveHttps', 'SaveLetsEncrypt', 'ClearHttpsCert']) {
        assert.deepEqual(said(await post(handler, { httpsEnabled: 'true', leDomain: 'x' })), refused, handler);
    }
    assert.deepEqual(said(await send(pfx(''), { httpsEnabled: 'true' })), refused);
    assert.deepEqual([saved(file), existsSync(path)], [before, false]);
});

test('the restart button is there only where something starts the server again; the scripts only for who gets the tab', async (t) => {
    const button = 'onclick="restartService()"';
    assert.ok(!(await network(t).page()).includes(button));
    const { page } = network(t, { host: host({ supervised: true }) });
    const admin = await page();
    assert.ok(admin.includes(button) && admin.includes('id="restart-status"') && admin.includes('/js/settings-network.js?v='));
    for (const roles of ['Manager', 'Viewer']) assert.ok(!(await page({ roles })).includes('settings-network.js'), roles);
});

test('the served certificate file lacks its issuer: the tab names it, as long as a file is there', async (t) => {
    const notice = 'Die Zertifikatsdatei enthält das Zertifikat des Ausstellers &lt;Zwischenstelle&gt; nicht.';
    const lacking = host({}, { missingIssuer: '<Zwischenstelle>' });
    for (const [cert, state, shown] of [[Buffer.from('x'), lacking, true], [null, lacking, false], [Buffer.from('x'), host({}, { missingIssuer: null }), false]] as const)
        assert.equal((await network(t, { cert, host: state, values: MANUAL }).page({ lang: 'de' })).includes(notice), shown);
});

const SAVED = 'HTTPS settings saved. Restart the service for changes to take effect.';
const WRONG = ['error', 'The password does not fit this certificate file. Nothing was saved.'];
const NO_CERT = ['error', 'This file does not hold a certificate for a server with its private key, or its form is not supported. Nothing was saved.'];

test('a certificate is saved with its password, for the service user only; what does not fit saves nothing', async (t) => {
    const { send, post, file, path } = network(t);
    const on = { httpsEnabled: 'true', httpsPort: '8443', httpsDomain: ' a.example ' };
    assert.deepEqual(said(await send(pfx('one'), { ...on, httpsCertPassword: 'two' })), WRONG);
    assert.deepEqual(said(await send(pfx('one'), on)), WRONG);
    assert.deepEqual(said(await send(Buffer.from('no certificate'), on)), NO_CERT);
    assert.deepEqual(said(await send(pfx('one').subarray(0, 900), { ...on, httpsCertPassword: 'one' })), NO_CERT);
    assert.deepEqual([saved(file), existsSync(path)], [{}, false]);

    const one = pfx('one');
    assert.deepEqual(said(await send(one, { ...on, httpsCertPassword: 'one' })), ['success', SAVED]);
    const now = { 'https.mode': 'manual', 'https.enabled': 'true', 'https.port': '8443', 'https.domain': 'a.example', 'https.cert.password': 'one' };
    assert.deepEqual([saved(file), readFileSync(path), statSync(path).mode & 0o777], [now, one, 0o600]);
    assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.startsWith('https.pfx')), ['https.pfx']);

    // A new password alone has to fit the file in place; without one the saved one stays
    assert.deepEqual(said(await post('SaveHttps', { ...on, httpsCertPassword: 'two' })), WRONG);
    assert.deepEqual(said(await send(null, { ...on, httpsCertPassword: 'one' })), ['success', SAVED]);
    assert.deepEqual(said(await send(null, on)), ['success', SAVED]);
    assert.deepEqual(saved(file), now);
    // A new file: with the saved password, with none at all, and with another one
    const again = pfx('one'), open = pfx('');
    assert.deepEqual(said(await send(again, on)), ['success', SAVED]);
    assert.deepEqual([saved(file), readFileSync(path)], [now, again]);
    assert.deepEqual(said(await send(pfx('three'), on)), WRONG);
    assert.deepEqual([saved(file), readFileSync(path)], [now, again]);
    assert.deepEqual(said(await send(open, on)), ['success', SAVED]);
    assert.deepEqual([saved(file), readFileSync(path)], [{ ...now, 'https.cert.password': null }, open]);
});

test('switching HTTPS on checks the file in place; already on, or off without a file, there is nothing to check', async (t) => {
    const { post, file } = network(t, { cert: Buffer.from('no certificate') });
    assert.deepEqual(said(await post('SaveHttps', { httpsEnabled: 'true' })), NO_CERT);
    assert.deepEqual(saved(file), {});
    assert.deepEqual(said(await post('SaveHttps', { httpsEnabled: 'false' })), ['success', SAVED]);
    // A port alone is saved also beside a file that cannot be checked; a password, or the way back from Let's Encrypt, is not
    const on = network(t, { values: MANUAL, cert: Buffer.from('of another form') });
    assert.deepEqual(said(await on.post('SaveHttps', { httpsEnabled: 'true', httpsPort: '8443' })), ['success', SAVED]);
    assert.deepEqual([saved(on.file)['https.port'], saved(on.file)['https.cert.password']], ['8443', PASSWORD]);
    assert.deepEqual(said(await on.post('SaveHttps', { httpsEnabled: 'true', httpsCertPassword: 'x' })), NO_CERT);
    const back = network(t, { values: LETS, cert: Buffer.from('of another form') });
    assert.deepEqual(said(await back.post('SaveHttps', { httpsEnabled: 'true' })), NO_CERT);
    const none = network(t);
    assert.deepEqual(said(await none.post('SaveHttps', { httpsCertPassword: 'later' })), ['success', SAVED]);
    assert.equal(saved(none.file)['https.cert.password'], 'later');
});

test('without a certificate file HTTPS is not switched on: refused, and nothing changes, also not the automatic certificate', async (t) => {
    const refused = ['error', 'There is no certificate yet. Choose a .pfx file. Nothing was saved.'];
    for (const values of [{}, LETS, { ...LETS, 'https.enabled': 'false' }, { ...MANUAL, 'https.enabled': 'false' }]) {
        const { post, send, file, path } = network(t, { values });
        const on = { httpsEnabled: 'true', httpsPort: '8443', httpsDomain: 'a.example' };
        for (const form of [on, { ...on, httpsCertPassword: 'later' }]) for (const answer of [await post('SaveHttps', form), await send(null, form)]) assert.deepEqual(said(answer), refused);
        assert.deepEqual([saved(file), existsSync(path)], [values, false]);
    }
    const { post } = network(t, { values: LETS });
    assert.deepEqual(said(await post('SaveHttps', { httpsEnabled: 'true' }, { lang: 'de' })), ['error', 'Es gibt noch kein Zertifikat. Eine .pfx-Datei auswählen. Es wurde nichts gespeichert.']);
});

test("the automatic certificate: the form for one's own has no tick, and does not end it without one; with one it changes to the stored or a new file", async (t) => {
    const ticks = (page: string): string[] => [...page.matchAll(/id="(le-enabled|https-enabled)"[^>]*? checked/g)].map((m) => m[1]!);
    const stays = "The automatic certificate is in use. To change to your own, switch on 'Enable HTTPS'. To end it, switch off 'Enable automatic HTTPS' in its form. Nothing was saved.";
    for (const cert of [null, pfx(PASSWORD)]) {
        const { page, post, send, file, path } = network(t, { values: { ...LETS, 'https.cert.password': PASSWORD }, cert });
        assert.deepEqual(ticks(await page()), ['le-enabled']);
        const before = saved(file);
        for (const answer of [await post('SaveHttps', {}), await post('SaveHttps', { httpsPort: '8443', httpsCertPassword: PASSWORD }), await send(null), await send(pfx(PASSWORD))])
            assert.deepEqual(said(answer), ['error', stays]);
        assert.deepEqual([saved(file), existsSync(path) ? readFileSync(path) : null], [before, cert]);
        // With the stored file the tick is enough; without one it takes a file
        assert.deepEqual(said(await send(cert === null ? pfx(PASSWORD) : null, { httpsEnabled: 'true' })), ['success', SAVED]);
        assert.deepEqual([saved(file)['https.mode'], saved(file)['https.enabled'], existsSync(path)], ['manual', 'true', true]);
        assert.deepEqual(ticks(await page()), ['https-enabled']);
    }
    assert.deepEqual(ticks(await network(t, { values: { ...LETS, 'https.enabled': 'false' } }).page()), []);
});

test('the port: 1 to 65535, everything else is 443', async (t) => {
    const { post, file } = network(t);
    for (const [sent, want] of [['1', '1'], ['65535', '65535'], ['65536', '443'], ['0', '443'], ['-1', '443'], ['abc', '443'], ['', '443']]) {
        await post('SaveHttps', { httpsPort: sent! });
        assert.equal(saved(file)['https.port'], want, sent);
    }
});

test('the size of the form: a file of 1 MiB is read, one byte more is 413; a form of another kind works without a file', async (t) => {
    const { send, post, file } = network(t);
    assert.deepEqual(said(await send(Buffer.alloc(CERT_MAX_BYTES, 1))), NO_CERT);
    const over = await send(Buffer.alloc(CERT_MAX_BYTES + 1, 1));
    assert.deepEqual([over.status, await over.text(), saved(file)], [413, '', {}]);
    assert.equal((await post('SaveHttps', { httpsDomain: 'x'.repeat(70_000) })).status, 413);
    assert.deepEqual(said(await post('SaveHttps', { httpsDomain: 'a.example' })), ['success', SAVED]);
});

test('a database somebody else holds: 503, the file and the settings stay; the same for removing', async (t) => {
    const old = pfx(PASSWORD);
    const { send, post, file, path } = network(t, { values: MANUAL, cert: old });
    const lock = openDb(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    const late = (): Ask => ({ headers: sentAgo(11_500) }); // half a second of its 12 is left
    assert.equal((await send(pfx('new'), { httpsEnabled: 'true', httpsCertPassword: 'new' }, late())).status, 503);
    const began = performance.now();
    assert.equal((await post('ClearHttpsCert', {}, late())).status, 503);
    assert.ok(performance.now() - began > 200, 'it waited for the lock');
    lock.prepare('COMMIT').run();
    assert.deepEqual([saved(file), readFileSync(path)], [MANUAL, old]);
    assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.startsWith('https.pfx')), ['https.pfx']);
});

test('the settings and the file change together: a commit that fails, or a file that cannot be put, changes neither', async (t) => {
    const old = pfx(PASSWORD), fresh = pfx('new');
    const { send, file, path } = network(t, { values: MANUAL, cert: old });
    const folder = (): string[] => readdirSync(dirname(path)).filter((name) => name.startsWith('https.pfx')).sort();
    const save = (ask: Ask = {}): Promise<Response> => send(fresh, { httpsEnabled: 'true', httpsPort: '8443', httpsCertPassword: 'new' }, ask);
    const free = commitsFail(t, file);
    let put = 0;
    // Once the new file was in place the client leaves, which ends the tries
    const gone = new AbortController();
    const watch = setInterval(() => {
        if (!existsSync(`${path}.old`)) return;
        put++;
        gone.abort();
    }, 1);
    t.after(() => clearInterval(watch));
    const answer = await save({ signal: gone.signal });
    clearInterval(watch);
    assert.equal(answer.status, 503);
    assert.ok(put > 0, 'the new file was in place before the commit');
    assert.deepEqual([readFileSync(path), folder()], [old, ['https.pfx']]);
    free();
    assert.deepEqual(saved(file), MANUAL);
    // The place of the new file is taken
    mkdirSync(`${path}.new`);
    assert.equal((await save()).status, 500);
    assert.deepEqual([saved(file), readFileSync(path)], [MANUAL, old]);
    rmdirSync(`${path}.new`);
    assert.deepEqual(said(await save()), ['success', SAVED]);
    assert.deepEqual([saved(file)['https.cert.password'], readFileSync(path), folder()], ['new', fresh, ['https.pfx']]);
});

test('a commit that fails, then a next try that refuses: the file from before is back', async (t) => {
    const old = pfx(PASSWORD);
    const { send, file, path } = network(t, { values: MANUAL, cert: old });
    // The new file fits the saved password, which somebody else changes between two tries
    const free = commitsFail(t, file);
    let changed = false;
    const watch = setInterval(() => {
        if (changed || !existsSync(`${path}.old`)) return;
        changed = true;
        free();
        setting(file, 'https.cert.password', 'changed');
    }, 1);
    t.after(() => clearInterval(watch));
    assert.deepEqual(said(await send(pfx(PASSWORD), { httpsEnabled: 'true', httpsPort: '8443' })), WRONG);
    assert.ok(changed, 'the new file was in place before the refusal');
    assert.deepEqual(readFileSync(path), old);
    assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.startsWith('https.pfx')), ['https.pfx']);
    assert.deepEqual(saved(file), { ...MANUAL, 'https.cert.password': 'changed' });
});

test('both files are there, as nobody knew the end of an exchange: the next save begins with the one that fits', async (t) => {
    const old = pfx(PASSWORD);
    const { send, file, path } = network(t, { values: MANUAL, cert: pfx('not saved') });
    writeFileSync(`${path}.old`, old);
    assert.deepEqual(said(await send(null, { httpsEnabled: 'true', httpsDomain: 'a.example' })), ['success', SAVED]);
    assert.deepEqual([saved(file)['https.domain'], readFileSync(path), existsSync(`${path}.old`)], ['a.example', old, false]);
});

test('removing the certificate switches HTTPS off and forgets the password', async (t) => {
    const { post, file, path } = network(t, { values: MANUAL, cert: pfx(PASSWORD) });
    assert.deepEqual(said(await post('ClearHttpsCert', {})), ['success', 'Certificate removed. Restart the service to disable HTTPS.']);
    assert.deepEqual([saved(file), existsSync(path)], [{ ...MANUAL, 'https.enabled': 'false', 'https.cert.password': null }, false]);
});

test('removing a certificate that is left over keeps the automatic one', async (t) => {
    const { post, file, path } = network(t, { values: { ...LETS, 'https.cert.password': PASSWORD }, cert: pfx(PASSWORD) });
    assert.deepEqual(said(await post('ClearHttpsCert', {})), ['success', 'Certificate removed. The automatic certificate stays in use.']);
    assert.deepEqual([saved(file), existsSync(path)], [{ ...LETS, 'https.cert.password': null }, false]);
});

test("Let's Encrypt: refused in the order domain, address, terms; saved trimmed, and switched off without them", async (t) => {
    const { post, file } = network(t);
    const whole = { leEnabled: 'true', leDomain: ' a.example ', leEmail: ' a@b.example ', leAcceptTos: 'true' };
    const tries: [Record<string, string>, string][] = [
        [{ leEnabled: 'true' }, "A domain name is required for Let's Encrypt."],
        [{ ...whole, leEmail: ' ' }, "An email address is required for Let's Encrypt."],
        [{ ...whole, leAcceptTos: 'false' }, "You must accept the Let's Encrypt Terms of Service."],
    ];
    for (const [form, error] of tries) assert.deepEqual(said(await post('SaveLetsEncrypt', form)), ['error', error]);
    assert.deepEqual(saved(file), {});
    const text = "Let's Encrypt settings saved. Restart the service to obtain and enable the certificate. "
        + 'Make sure your domain points to this server and ports 80 and 443 are reachable.';
    assert.deepEqual(said(await post('SaveLetsEncrypt', whole)), ['success', text]);
    const now = { ...LETS, 'https.domain': 'a.example', 'https.letsencrypt.email': 'a@b.example' };
    assert.deepEqual(saved(file), now);
    assert.deepEqual(said(await post('SaveLetsEncrypt', {})), ['success', text]);
    assert.deepEqual(saved(file), { ...now, 'https.enabled': 'false', 'https.domain': null, 'https.letsencrypt.email': null, 'https.letsencrypt.tos': 'false' });
});

test('only an admin saves here', async (t) => {
    const denied = (res: Response, what: string): void => assert.deepEqual([res.status, res.headers.get('location')], [302, LOGIN_PATH], what);
    const { post, send, file } = network(t);
    for (const roles of ['Manager', 'Viewer']) {
        for (const handler of ['SaveHttps', 'SaveLetsEncrypt', 'ClearHttpsCert']) denied(await post(handler, {}, { roles }), handler);
        denied(await send(pfx(''), {}, { roles }), 'with a file');
    }
    assert.deepEqual(saved(file), {});
});

test('pages, answers and log lines hold no passwords', async (t) => {
    const { page, send, post, lines, path } = network(t, { values: MANUAL, cert: pfx(PASSWORD), host: host({ supervised: true }) });
    const seen: string[] = [await page(), await page({ lang: 'de' })];
    const note = async (res: Response): Promise<void> => void seen.push(JSON.stringify([...res.headers]), await res.text());
    const secret = 'typed-secret-1';
    await note(await send(pfx('x'), { httpsCertPassword: secret, httpsEnabled: 'true' }));
    await note(await post('SaveHttps', { httpsCertPassword: secret }));
    await note(await send(pfx(secret), { httpsCertPassword: secret, httpsEnabled: 'true' }));
    // The folder takes no file: the save fails with a mistake that is logged
    mkdirSync(`${path}.new`);
    const failed = await send(pfx(secret), { httpsCertPassword: secret });
    assert.equal(failed.status, 500);
    await note(failed);
    seen.push(await page(), JSON.stringify(lines));
    assert.ok(lines.length > 0);
    for (const value of [PASSWORD, secret]) assert.ok(!seen.join('\n').includes(value), value);
});
