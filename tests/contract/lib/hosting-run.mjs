// Sends the cases of the front door (hosting.mjs) and makes their records (expected/hosting.json). hosting.md describes
// the records.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Jar, afToken, send } from './http.mjs';
import { API_KEY, USERS } from './fixtures.mjs';
import { signIn } from './identities.mjs';
import { setCookieRecord } from './headers.mjs';
import { decodeEntities } from './digest.mjs';
import { maskJson, maskText } from './mask.mjs';
import { headerOf, rawRequest } from './raw-http.mjs';
import { WAIT_MS } from './receiver.mjs';
import { steadyClock } from './steady-clock.mjs';
import { moduleScripts } from '../../../server/src/pages/module-scripts.ts';

const WWWROOT = new URL('../../../server/wwwroot/', import.meta.url).pathname;
// Not part of the contract: the framing of the body, the time, and that the connection stays open, which some servers say
const FRAMING = new Set(['date', 'transfer-encoding', 'keep-alive', 'content-length']);
const staysOpen = (name, value) => name === 'connection' && value.toLowerCase() === 'keep-alive';
const WRONG_TOKEN = 'A'.repeat(86);
const LONG_TEXT = 2000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// How long an answer took, as the records say it
export const after = ms => (ms < 4500 ? 'at once' : ms < 15_000 ? 'about 5 s' : ms < 45_000 ? 'about 30 s' : 'later');

// The files served without a sign-in: path under wwwroot, also of the scripts in the folders of the modules -> bytes
export const staticFiles = () => new Map(readdirSync(WWWROOT, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => join(f.parentPath, f.name)).map(path => [relative(WWWROOT, path), path])
    .concat([...moduleScripts(WWWROOT)]).map(([name, path]) => [name, readFileSync(path)]));

// runHosting({ port, dataDir, logFile, tlsPort }, cases): sends the cases in order, those marked `apart` beside the
// others, and returns key -> record, in the order of the cases. A case without a record (its answer cannot be read, no
// sign-in) has the error instead, so that the others still count.
export async function runHosting(at, cases) {
    const client = new HostingClient(at);
    const results = new Map(cases.map(c => [c.key, null]));
    const run = async c => results.set(c.key, await client.run(c).catch(error => (error instanceof Error ? error : new Error(String(error)))));
    const apart = cases.filter(c => c.apart).map(run);
    for (const c of cases.filter(c => !c.apart)) await run(c);
    await Promise.all(apart);
    return results;
}

class HostingClient {
    files = staticFiles();
    jars = new Map();
    tokens = new Map();
    brakeCases = 0;

    constructor({ port, dataDir, logFile, tlsPort }) {
        Object.assign(this, { port, logFile, tlsPort, baseUrl: `http://127.0.0.1:${port}` });
        this.localKey = () => readFileSync(join(dataDir, 'local-api.key'), 'utf8').trim();
    }

    // One sign-in per user name and run; `fresh` makes another one
    async jar(identity, fresh = false) {
        if (['anonymous', 'apikey', 'local'].includes(identity)) return new Jar();
        if (fresh) return signIn(this.baseUrl, USERS[identity]?.username ?? identity);
        if (!this.jars.has(identity)) this.jars.set(identity, await signIn(this.baseUrl, USERS[identity]?.username ?? identity));
        return this.jars.get(identity);
    }

    // { cookie, token }: the token a page gives this visitor, and the cookies that go with it
    async ownToken(identity, fresh = false) {
        if (!fresh && this.tokens.has(identity)) return this.tokens.get(identity);
        const jar = await this.jar(identity, fresh);
        const page = await send(this.baseUrl, { path: jar.cookies.size ? '/Account' : '/Auth/Login', jar });
        // Before the first account only the setup page gives a token
        const token = afToken(page.status === 302 ? (await send(this.baseUrl, { path: '/Auth/Setup', jar })).text : page.text);
        if (token === null) throw new Error(`no token for ${identity}: ${page.status}`);
        const own = { cookie: jar.header, token };
        if (!fresh) this.tokens.set(identity, own);
        return own;
    }

    async tokenValue(kind, own) {
        switch (kind) {
            case 'own': return own.token;
            case 'wrong': return WRONG_TOKEN;
            case 'short': return own.token.slice(0, -1);
            case 'empty': return '';
            default: return (await this.ownToken(kind.replace(/^of-/, ''))).token; // of-viewer: the token of another sign-in
        }
    }

    // The request of a case as rawRequest takes it
    async request(c) {
        const { identity } = c;
        const signedIn = !['anonymous', 'apikey', 'local'].includes(identity);
        const own = c.header !== undefined || c.field !== undefined ? await this.ownToken(identity, c.fresh)
            : { cookie: signedIn ? (await this.jar(identity, c.fresh)).header : '' };
        const headers = [];
        let cookie = c.noTokenCookie && !signedIn ? '' : own.cookie;
        if (c.ended) cookie = await this.endedCookie(identity);
        if (typeof c.cookie === 'function') cookie = c.cookie(own.cookie);
        if (cookie) headers.push(['Cookie', cookie]);
        if (identity === 'apikey') headers.push(['X-Api-Key', API_KEY]);
        if (identity === 'local') headers.push(['X-Local-Secret', this.localKey()]);
        for (const kind of [c.header ?? []].flat()) headers.push(['RequestVerificationToken', await this.tokenValue(kind, own)]);
        headers.push(...(c.headers ?? []));
        if (c.etag) headers.push(...c.etag(...await this.validators(c.target)));
        let { body } = c;
        if (c.form) {
            const fields = { ...c.form, ...(c.field ? { __RequestVerificationToken: await this.tokenValue(c.field, own) } : {}) };
            if (c.multipart) {
                headers.push(['Content-Type', `multipart/form-data${c.multipart === 'no-boundary' ? '' : '; boundary=hosting'}`]);
                body = `${Object.entries(fields).map(([k, v]) => `--hosting\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('')}${c.multipart === 'cut' ? '' : '--hosting--\r\n'}`;
            } else {
                headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
                body = new URLSearchParams(fields).toString() + (c.formPad ?? '');
            }
        }
        const { target, method, version, host, fill, chunked, length, pace, head, waitMs, alpn, closeWaitMs } = c;
        const on = { port: this.port };
        if (c.on === 'tls') Object.assign(on, { port: this.tlsPort, tls: { servername: 'inventar.example.lan', alpn } });
        if (c.on === '80') on.port = 80;
        if (c.on === 'plain-on-tls') on.port = this.tlsPort;
        return { ...on, target, method, version, host, headers, body, fill, chunked, length, pace, head, waitMs, closeWaitMs };
    }

    // The ETag and the Last-Modified of a static file
    async validators(target) {
        const res = await rawRequest({ port: this.port, target });
        return [headerOf(res, 'etag'), headerOf(res, 'last-modified')];
    }

    // The cookies of a sign-in that was ended by a sign-out
    async endedCookie(identity) {
        const { cookie, token } = await this.ownToken(identity, true);
        const res = await rawRequest({ port: this.port, method: 'POST', target: '/Auth/Logout', headers: [['Cookie', cookie], ['RequestVerificationToken', token]] });
        if (res.status !== 302) throw new Error(`sign-out of ${identity}: ${res.status}`);
        return cookie;
    }

    async run(c) {
        if (c.seen) return this.seen(c);
        const request = await this.request(c);
        if (c.timed) request.steady = await steadyClock();
        // A refused body may break the connection before the answer is read: such a case is sent again. So is a timed one
        // while which the computer stood still, so that its time says nothing: the wall clock and the one that stands
        // still with the computer then give it two different labels
        for (let tries = c.fill || c.timed ? 5 : 1; ; tries--) {
            const answer = await rawRequest(request);
            const counts = c.timed ? after(answer.ms) === after(answer.steadyMs) : answer.status !== null;
            if (counts || tries <= 1) return this.record(c, answer);
        }
    }

    record(c, { status, headers, body, closed, ms, alpn }) {
        const record = { status };
        if (status !== null && status < 500) {
            record.headers = this.headers(headers, body, c);
            record.body = this.body(headers, body, c);
        }
        if (c.shell) record.user = shellUser(body.toString('utf8'));
        if (c.timed) Object.assign(record, c.timed === 'unread' ? {} : { closed }, { after: after(ms) });
        if (alpn !== undefined) record.alpn = alpn;
        return record;
    }

    mask(value) {
        return value.replaceAll(`127.0.0.1:${this.port}`, '<host>').replaceAll(`127.0.0.1:${this.tlsPort}`, '<tls-host>')
            .replace(/([?&]v=)[A-Za-z0-9._-]+/g, '$1<v>');
    }

    headers(list, body, c) {
        const out = {};
        const names = [...new Set(list.map(([name]) => name.toLowerCase()))].filter(name => !FRAMING.has(name)).sort();
        for (const name of names) {
            const value = headerOf({ headers: list }, name);
            if (staysOpen(name, value)) continue;
            if (name === 'set-cookie') out[name] = list.filter(([k]) => k.toLowerCase() === name).map(([, v]) => setCookieRecord(v)).sort();
            else if (name === 'etag') out[name] = value.replace(/"[^"]*"/, '"<etag>"');
            else if (name === 'last-modified') out[name] = '<date>';
            else if (name === 'x-swagger-ui-version') out[name] = '<ver>';
            else if (name === 'content-range') out[name] = this.sized(value, c);
            else out[name] = this.mask(value);
        }
        // The length counts where a file is asked for: a HEAD has it too, and a part has its own
        const length = headerOf({ headers: list }, 'content-length');
        if (c.file && length !== null) out['content-length'] = this.sized(length, c);
        return out;
    }

    // A number that counts from the end of the file of the case as "<size>" or "<size-5>", as a changed file has another size
    sized(value, c) {
        const size = this.files.get(c.file)?.length;
        return value.replace(/\d+/g, n => (Number(n) === size ? '<size>' : Number(n) > size / 2 && Number(n) < size ? `<size-${size - n}>` : n));
    }

    body(headers, body, c) {
        if (body.length === 0) return '';
        const file = c.file && this.files.get(c.file);
        if (file) {
            if (file.equals(body)) return '<the file>';
            const range = headerOf({ headers }, 'content-range')?.match(/^bytes (\d+)-(\d+)\//);
            if (range && file.subarray(Number(range[1]), Number(range[2]) + 1).equals(body)) return '<the part>';
        }
        const text = body.toString('utf8');
        const type = headerOf({ headers }, 'content-type') ?? '';
        if (type.startsWith('text/html')) {
            const title = text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
            return `<page ${text.match(/<html\b[^>]*\blang="([^"]*)"/i)?.[1] ?? '-'}: ${decodeEntities(title).replace(/\s+/g, ' ').trim()}>`;
        }
        if (text.length > LONG_TEXT) return '<long>';
        if (/^application\/(.*\+)?json/.test(type)) return maskJson(JSON.parse(text));
        return maskText(text);
    }

    // What the server takes the visitor for with these headers: the address a page that needs a sign-in sends to
    // (scheme and host), whether a cookie is for https only, and the client's address, which the sign-in brake writes to
    // the log at the fifth failed sign-in of a name (server/src/signin/brake.ts).
    async seen(c) {
        const headers = c.headers ?? [];
        const from = { port: this.port, host: c.host };
        const challenge = await rawRequest({ ...from, target: '/Account?a=1', headers });
        const page = await rawRequest({ ...from, target: '/Auth/Login', headers });
        const record = { challenge: headerOf(challenge, 'location') === null ? challenge.status : this.mask(headerOf(challenge, 'location')) };
        const line = headerOf(page, 'set-cookie');
        if (page.status !== 200 || line === null) return { ...record, page: page.status };
        record.secure = /;\s*secure\b/i.test(line);
        const token = afToken(page.body.toString('utf8'));
        const username = `hosting-${++this.brakeCases}`;
        const before = readFileSync(this.logFile, 'utf8').length;
        const tries = await Promise.all(Array.from({ length: 5 }, () => rawRequest({
            ...from, method: 'POST', target: '/Auth/Login', body: new URLSearchParams({ username, password: 'Wrong-Test-Only-1!' }).toString(),
            headers: [...headers, ['Cookie', line.split(';')[0]], ['RequestVerificationToken', token], ['Content-Type', 'application/x-www-form-urlencoded']],
        })));
        const wrong = tries.find(t => t.status !== 400 || !t.body.length);
        if (wrong) throw new Error(`${c.key}: a failed sign-in answered ${wrong.status}`);
        for (const until = Date.now() + WAIT_MS; ;) {
            const client = readFileSync(this.logFile, 'utf8').slice(before).match(/sign-in brake: login from (.*?) waits 15 min/)?.[1];
            if (client !== undefined) return { ...record, client };
            if (Date.now() > until) throw new Error(`${c.key}: no line of the sign-in brake in the log`);
            await sleep(20);
        }
    }
}

// The names of the signed-in user in the frame of a page: the user menu, and what the scan list is kept under
function shellUser(html) {
    const text = pattern => { const m = html.match(pattern); return m ? decodeEntities(m[1]) : null; };
    return { menu: text(/<span class="dropdown-header">([^<]*)<\/span>/), name: text(/\bdata-name="([^"]*)"/), account: text(/\bdata-account="([^"]*)"/) };
}
