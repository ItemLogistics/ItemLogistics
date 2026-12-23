// The routes of the tunnels (hosting/tunnel/routes.ts, #65 step 12f), asked through the front's own checks: the recorded answers
// of the group "tunnel" (tests/contract/expected/hosting.json) are compared by tests/contract/hosting.sh, the rest is here.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { matcher } from '../src/front/match.ts';
import { checkToken } from '../src/front/token.ts';
import { checkVisitor, visitorHeaders } from '../src/front/visitor.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { PUBLIC_KEY } from '../src/hosting/tunnel/keys.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING } from '../src/routes/hosting.ts';
import { call, cookieOf, pageToken, parts, signIn } from './front-call-helpers.ts';
import { newKey } from './helpers.ts';
import { rows, setting } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { SAM } from './signin-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { DEMO, standIn, testTunnels } from './tunnel-helpers.ts';

const STARTS = ['start-quick', 'start-named', 'start-localtunnel', 'start-serveo'];
const POSTS = [...STARTS, 'generate-serveo-key', 'regenerate-serveo-key', 'stop'];

interface Sent { readonly body?: string; readonly type?: string; readonly language?: string; readonly token?: boolean }

function served(t: TestContext, own?: HostState) {
    const tunnels = testTunnels(t);
    const p = parts(tunnels.file);
    const key = newKey();
    const app = createApp(key, texts, () => {}, { sessions: p.sessions, db: dbAccess(tunnels.file), host: own ?? tunnels.host, hosting: true });
    const match = matcher([...FORWARDED, ...HOSTING]);
    const as = (cookie: Record<string, string>) => async (method: string, name: string, { body, type = 'application/json', language, token = true }: Sent = {}): Promise<[number, string]> => {
        const path = `/api/tunnel/${name}`;
        const user = p.sessions!.check(cookie['Cookie']?.replace('inv_session=', '') ?? '');
        const headers: Record<string, string> = { ...cookie, ...(body === undefined ? {} : { 'Content-Type': type }), ...(token && user !== null ? { RequestVerificationToken: pageToken(user) } : {}) };
        const asked = call({ method, path, match: match(method, path), headers, ...(language === undefined ? {} : { language }) });
        let answer = await checkVisitor(asked, p) ?? (method === 'POST' ? await checkToken(asked, p) : null);
        answer ??= await app.request(path, { method, headers: { ...headers, ...visitorHeaders(asked, p), [KEY_HEADER]: key, [CULTURE_HEADER]: asked.language }, ...(body === undefined ? {} : { body }) });
        return [answer.status, await answer.text()];
    };
    return { ...tunnels, admin: as(cookieOf(signIn(tunnels.file))), staff: as(cookieOf(signIn(tunnels.file, SAM))), nobody: as({}) };
}

test('only an admin gets an answer, a change only with the token, and a start only while tunnels are switched on', async (t) => {
    const { admin, staff, nobody, file, host, lookups } = served(t);
    for (const name of POSTS) assert.deepEqual([await nobody('POST', name), await staff('POST', name), await admin('POST', name, { token: false })], [[401, ''], [403, ''], [400, '']], name);
    assert.deepEqual([await nobody('GET', 'status'), await staff('GET', 'status')], [[401, ''], [403, '']]);
    setting(file, 'privacy.tunnels', 'false');
    // Whatever the body is
    for (const name of STARTS) for (const body of ['{"token":"x","subdomain":"y"}', 'no JSON'])
        assert.deepEqual(await admin('POST', name, { body }), [403, '{"error":"Tunnels are turned off."}'], name);
    assert.deepEqual(await admin('POST', 'start-quick', { language: 'de' }), [403, '{"error":"Tunnel sind ausgeschaltet."}']);
    assert.deepEqual([host.tunnel().state, lookups], ['Stopped', []]);
});

test('start, status and stop; a second start is answered the same and does nothing', async (t) => {
    const { admin, data, is } = served(t);
    standIn(join(data, 'tools', 'cloudflared'), `echo "${DEMO}" >&2; exec sleep 300`);
    assert.deepEqual(await admin('GET', 'status'), [200, '{"state":"Stopped","url":null,"error":null}']);
    assert.deepEqual(await admin('POST', 'start-quick'), [200, '']);
    // Known at once, so a page that asks right after the answer goes on asking
    assert.deepEqual(await admin('GET', 'status'), [200, '{"state":"Starting","url":null,"error":null}']);
    await is('Running');
    assert.deepEqual(await admin('POST', 'start-named', { body: '{"token":"abc"}' }), [200, '']);
    assert.deepEqual(await admin('GET', 'status'), [200, `{"state":"Running","url":"${DEMO}","error":null}`]);
    assert.deepEqual(await admin('POST', 'stop'), [200, '']);
    assert.deepEqual(await admin('GET', 'status'), [200, '{"state":"Stopped","url":null,"error":null}']);
    standIn(join(data, 'tools', 'cloudflared'), 'exit 1');
    assert.deepEqual(await admin('POST', 'start-named', { body: '{"TOKEN":"abc","publicUrl":"shop.example.test"}' }), [200, '']);
    await is('Error');
    assert.deepEqual(await admin('GET', 'status', { language: 'de' }), [200, '{"state":"Error","url":null,"error":"Der Tunnel wurde sofort wieder beendet. Das Token prüfen."}']);
});

const UNREAD = '{"error":"The request is not valid."}';

test('a start without its token or name, or with a body that cannot be read, starts nothing', async (t) => {
    const { admin, host } = served(t);
    for (const [name, text, german] of [['start-named', 'Token is required.', 'Das Token fehlt.'], ['start-localtunnel', 'Subdomain is required.', 'Die Subdomain fehlt.'], ['start-serveo', 'Subdomain is required.', 'Die Subdomain fehlt.']] as const) {
        for (const body of ['{}', 'null', '{"token":" ","subdomain":""}', '{"token":null,"subdomain":null}']) assert.deepEqual(await admin('POST', name, { body }), [400, JSON.stringify({ error: text })], `${name} ${body}`);
        assert.deepEqual(await admin('POST', name, { body: '{}', language: 'de' }), [400, JSON.stringify({ error: german })]);
        for (const body of ['', '[1]', '{"token":1,"subdomain":1}', 'x']) assert.deepEqual(await admin('POST', name, { body }), [400, UNREAD], `${name} ${body}`);
        assert.deepEqual(await admin('POST', name, { body: '{"token":"a","subdomain":"a"}', type: 'text/plain' }), [400, UNREAD]);
        assert.deepEqual(await admin('POST', name, { body: `{"token":"${'a'.repeat(70_000)}"}` }), [413, UNREAD]);
    }
    assert.equal(host.tunnel().state, 'Stopped');
});

test('the SSH key: shown when there is one, else made; a failure says so as JSON', async (t) => {
    const { admin, bin, file } = served(t);
    standIn(join(bin, 'ssh-keygen'), 'exit 1');
    assert.deepEqual(await admin('POST', 'generate-serveo-key'), [500, '{"error":"Generation failed. Check that OpenSSH Client is installed."}']);
    setting(file, PUBLIC_KEY, 'ssh-rsa old');
    assert.deepEqual(await admin('POST', 'generate-serveo-key'), [200, '{"publicKey":"ssh-rsa old"}']);
    standIn(join(bin, 'ssh-keygen'), 'echo private >"$6"; echo "ssh-rsa new" >"$6.pub"');
    assert.deepEqual(await admin('POST', 'regenerate-serveo-key'), [200, '{"publicKey":"ssh-rsa new"}']);
    assert.equal(rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', PUBLIC_KEY)[0]!['Value'], 'ssh-rsa new');
    // A new one that fails: the answer names no key, so that nobody takes the old one for it
    standIn(join(bin, 'ssh-keygen'), 'exit 1');
    assert.deepEqual(await admin('POST', 'regenerate-serveo-key'), [500, '{"error":"Generation failed. Check that OpenSSH Client is installed."}']);
});

test('a server that has no tunnels refuses every start', async (t) => {
    const { admin } = served(t, { app: parts(null).info, tunnel: () => ({ state: 'Stopped', url: null, error: null }), stopTunnel: () => Promise.resolve() });
    for (const name of STARTS) assert.equal((await admin('POST', name, { body: '{"token":"x","subdomain":"y"}' }))[0], 403, name);
    assert.deepEqual(await admin('GET', 'status'), [200, '{"state":"Stopped","url":null,"error":null}']);
    assert.deepEqual(await admin('POST', 'stop'), [200, '']);
});

test('switching tunnels off on the Settings page ends the one that runs, before the answer', async (t) => {
    const tunnels = testTunnels(t);
    standIn(join(tunnels.data, 'tools', 'cloudflared'), `echo "${DEMO}" >&2; exec sleep 300`);
    tunnels.host.tunnels.start({ kind: 'quick' });
    await tunnels.is('Running');
    const { ask } = settingsApp(t, { host: tunnels.host });
    assert.equal((await ask('?handler=SaveInternet', { form: { maps: 'true', updates: 'true', tunnels: 'true' } })).status, 302);
    assert.equal(tunnels.host.tunnel().state, 'Running');
    assert.equal((await ask('?handler=SaveInternet', { form: { maps: 'true', updates: 'true' } })).status, 302);
    assert.equal(tunnels.host.tunnel().state, 'Stopped');
});
