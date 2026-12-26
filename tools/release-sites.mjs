// The two sites a release is published on, for tools/publish-release.mjs: their addresses, and what it does with the releases of
// Forgejo and GitHub through their APIs. A token goes only to its own site, in a header, and is in no message. A published
// release is never changed here, only a draft.
import { createHash } from 'node:crypto';
import { request as http } from 'node:http';
import { request as https } from 'node:https';

/** The two sites of the project; --trial takes others and refuses these. */
export const REAL = { forgejo: 'https://forgejo.skyfar.de/SkyfaR/ItemLogistics', github: 'https://github.com/ItemLogistics/ItemLogistics' };

const SHORT = 3 * 60_000;
const LONG = 60 * 60_000; // for a file
const STILL = 5 * 60_000; // for a file on its way of which nothing moves
const PIECE = 64 * 1024;
const PAGES = 100;

const fail = (message) => {
    throw new Error(message);
};
const same = (a, b) => createHash('sha256').update(a).digest('hex') === createHash('sha256').update(b).digest('hex');

/**
 * Sends a file and gives the answer. fetch cannot do it: it stops when the answer has not begun after five minutes, also while
 * the file is still on its way, and so a slow line would never get the package through. The file goes in pieces with a clock of
 * its own: over https the time limit of the socket does not see that one large piece is still moving.
 */
export const upload = (url, { method, headers, body, signal, still = STILL, ...tls }) => new Promise((resolve, reject) => {
    let clock;
    const moved = () => {
        clearTimeout(clock);
        clock = setTimeout(() => request.destroy(Object.assign(new Error('nothing moves any more'), { code: 'ETIMEDOUT' })), still);
    };
    const request = (url.startsWith('https:') ? https : http)(url, { method, headers: { ...headers, 'Content-Length': body.length }, signal, ...tls }, (answer) => {
        const parts = [];
        answer.on('data', (part) => { moved(); parts.push(part); }).on('error', reject)
            .on('end', () => resolve({ status: answer.statusCode, ok: answer.statusCode >= 200 && answer.statusCode < 300, data: Buffer.concat(parts) }));
    });
    request.on('error', reject).on('close', () => clearTimeout(clock));
    let at = 0;
    const next = () => {
        moved();
        while (at < body.length) if (!request.write(body.subarray(at, at += PIECE))) return void request.once('drain', next);
        request.end();
    };
    next();
});

/** An address <server>/<owner>/<repository> with what belongs to it: the API, where files go, and the address for git. */
export function place(kind, address, git) {
    const m = /^(https?:\/\/[^/@\s]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(address) ?? fail(`not the address of a repository: ${address}`);
    const [origin, repo] = [new URL(m[1]).origin, `${m[2]}/${m[3]}`];
    if (!origin.startsWith('https:') && new URL(origin).hostname !== '127.0.0.1') fail(`${address} does not start with https://`);
    const url = `${origin}/${repo}`;
    if (kind === 'forgejo') return { kind, name: 'Forgejo', url, repo, api: `${origin}/api/v1/repos/${repo}`, uploads: `${origin}/api/v1/repos/${repo}` };
    if (origin !== 'https://github.com') {
        return { kind, name: 'GitHub', url, repo, api: `${origin}/api/v3/repos/${repo}`, uploads: `${origin}/api/uploads/repos/${repo}`, git: git ?? fail('a GitHub at another address needs --github-git') };
    }
    if (git !== undefined) fail('--github-git is only for a GitHub at another address');
    return { kind, name: 'GitHub', url, repo, api: `https://api.github.com/repos/${repo}`, uploads: `https://uploads.github.com/repos/${repo}`, git: `git@github.com:${repo}.git` };
}

/** Whether an address, also one for git, is that of a real site, however it is written. */
export const isReal = (address) => /(^|[/:])(skyfar|itemlogistics)\/itemlogistics(\.git)?\/*$/i.test(address);

export class Site {
    #token;

    constructor(at, token) {
        Object.assign(this, at);
        this.#token = token;
    }

    get hasToken() {
        return Boolean(this.#token);
    }

    async #fetch(method, url, { headers = {}, body, anonymous = false, time = SHORT }) {
        headers = { ...headers, 'User-Agent': 'publish-release' }; // GitHub refuses a request without one
        const { origin } = new URL(url);
        if (![this.url, this.api, this.uploads].some((own) => new URL(own).origin === origin)) fail(`${this.name} names an address of another server: ${origin}`);
        if (!anonymous) headers = { ...headers, Authorization: `${this.kind === 'forgejo' ? 'token' : 'Bearer'} ${this.#token ?? fail(`there is no token for ${this.name}`)}` };
        const where = `${this.name}: ${method} ${new URL(url).pathname}`;
        const signal = AbortSignal.timeout(time);
        try {
            if (Buffer.isBuffer(body)) return { where, ...await upload(url, { method, headers, body, signal }) };
            const answer = await fetch(url, { method, headers, body, redirect: method === 'GET' ? 'follow' : 'error', signal });
            return { where, status: answer.status, ok: answer.ok, data: Buffer.from(await answer.arrayBuffer()) };
        } catch (error) {
            return fail(`${where}: ${signal.aborted ? 'no answer in time' : `no connection (${error.cause?.code ?? error.code ?? error.name})`}`);
        }
    }

    #refused({ where, status, data }) {
        // The token goes first: a cut within it would leave a part that is not found any more
        const text = data.toString('utf8');
        return fail(`${where}: HTTP ${status} ${(this.#token ? text.replaceAll(this.#token, '***') : text).replace(/[^\x20-\x7e]+/g, ' ').slice(0, 300)}`);
    }

    /** An answer of the API as JSON; null for "not found". */
    async call(method, path, body, options = {}) {
        const headers = { Accept: this.kind === 'github' ? 'application/vnd.github+json' : 'application/json', ...(this.kind === 'github' && { 'X-GitHub-Api-Version': '2022-11-28' }),
            ...(body !== undefined && { 'Content-Type': 'application/json' }) };
        const answer = await this.#fetch(method, `${this.api}${path}`, { headers, body: body && JSON.stringify(body), ...options });
        if (answer.status === 404 && method === 'GET') return null;
        if (!answer.ok) return this.#refused(answer);
        try {
            return answer.data.length === 0 ? null : JSON.parse(answer.data.toString('utf8'));
        } catch {
            return fail(`${answer.where}: the answer is not JSON`);
        }
    }

    async #list(path) {
        const all = [];
        const limit = this.kind === 'forgejo' ? 50 : 100;
        for (let page = 1; page <= PAGES; page++) {
            const part = await this.call('GET', `${path}?${this.kind === 'forgejo' ? 'limit' : 'per_page'}=${limit}&page=${page}`);
            if (!Array.isArray(part)) return fail(`${this.name}: ${path} is not there, or the token may not see it`);
            all.push(...part);
            // A server can give fewer than asked for: only an empty page is the last one
            if (part.length === 0) return all;
        }
        return fail(`${this.name}: ${path} has more than ${PAGES} pages`);
    }

    /** The release of a tag, also a draft; null without one. */
    async release(tag) {
        const found = (await this.#list('/releases')).filter((release) => release.tag_name === tag);
        if (found.length > 1) fail(`${this.name} has ${found.length} releases for ${tag}; delete the wrong drafts by hand`);
        return found[0] ?? null;
    }

    async #assets(release) {
        const path = `/releases/${release.id}/assets`;
        // Forgejo gives this list without pages
        return this.kind === 'forgejo' ? await this.call('GET', path) ?? fail(`${this.name}: the files of the release are not there`) : this.#list(path);
    }

    async #holds(asset, data) {
        if (asset.size !== data.length || (asset.state ?? 'uploaded') !== 'uploaded') return false;
        const url = this.kind === 'forgejo' ? asset.browser_download_url : `${this.api}/releases/assets/${asset.id}`;
        const answer = await this.#fetch('GET', url, { headers: { Accept: 'application/octet-stream' }, time: LONG });
        return answer.ok ? same(answer.data, data) : this.#refused(answer);
    }

    async #attach(release, name, data) {
        let [body, headers] = [data, { 'Content-Type': 'application/octet-stream' }];
        if (this.kind === 'forgejo') {
            const form = new FormData();
            form.append('attachment', new Blob([data]), name);
            const packed = new Response(form);
            [body, headers] = [Buffer.from(await packed.arrayBuffer()), { 'Content-Type': packed.headers.get('content-type') }];
        }
        const answer = await this.#fetch('POST', `${this.uploads}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { headers, body, time: LONG });
        if (!answer.ok) this.#refused(answer);
    }

    /**
     * Compares the files (name to bytes) with those of a release and changes nothing: the ones still to be sent, each with the
     * other file of that name on the draft, if there is one. The files named in fixed must be there: they come from CI and are
     * what was compared and signed, so another one is never replaced. A published release must have all of them.
     */
    async compare(release, files, { fixed = [], log = () => {} } = {}) {
        const held = new Map();
        for (const asset of await this.#assets(release)) {
            if (!files.has(asset.name)) fail(`the release on ${this.name} has a file that does not belong to it: ${asset.name}`);
            if (held.has(asset.name)) fail(`the release on ${this.name} has ${asset.name} twice`);
            held.set(asset.name, asset);
        }
        const missing = new Map();
        for (const [name, data] of files) {
            const asset = held.get(name);
            if (asset && await this.#holds(asset, data)) {
                log(`${this.name}: ${name} is there`);
                continue;
            }
            if (!release.draft) fail(`the release on ${this.name} is published, but ${name} ${asset ? 'is another file there' : 'is missing'}. It is not changed any more: a mistake becomes the next version.`);
            if (fixed.includes(name)) fail(`the draft on ${this.name} ${asset ? `has another ${name} than the folder` : `has no ${name}`}: take the files of the draft, compare and sign those`);
            missing.set(name, asset);
        }
        return missing;
    }

    /** Brings the files that compare() misses onto a draft and reads each of them back, so a second run goes on where the first one stopped. */
    async bring(release, files, { fixed, log = () => {} } = {}) {
        for (const [name, asset] of await this.compare(release, files, { fixed, log })) {
            const data = files.get(name);
            if (asset) await this.call('DELETE', this.kind === 'forgejo' ? `/releases/${release.id}/assets/${asset.id}` : `/releases/assets/${asset.id}`);
            await this.#attach(release, name, data);
            const now = (await this.#assets(release)).filter((a) => a.name === name);
            if (now.length !== 1 || !await this.#holds(now[0], data)) fail(`${this.name} gives back another ${name} than was sent; start again`);
            log(`${this.name}: ${name} attached and read back`);
        }
    }
}
