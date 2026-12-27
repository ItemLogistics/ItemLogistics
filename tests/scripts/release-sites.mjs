// For publish-release.test.mjs: a release in a throwaway repository with a signed tag, signed with a throwaway key, and a
// pretended Forgejo and GitHub on 127.0.0.1. GitHub's git side is a bare repository in the same temporary folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { rawPublicKey } from '../../server/src/update/keys.ts';
import { assetName, manifestText } from '../../server/src/update/rules.ts';
import { archive } from '../../tools/source-archive.mjs';

export const VERSION = '1.0.0';
export const TAG = `v${VERSION}`;
export const PACKAGE = assetName(VERSION);
export const SOURCES = 'zbar-wasm-0.11.0-source.tar.gz';
export const NAMES = [PACKAGE, `${PACKAGE}.sha256`, `${PACKAGE}.manifest.json`, `${PACKAGE}.sig.json`, SOURCES];
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const hasSshKeygen = spawnSync('ssh-keygen', ['-?']).error === undefined;

const work = mkdtempSync(join(tmpdir(), 'publish-release-test-'));
after(() => rmSync(work, { recursive: true, force: true }));
export const folder = (name) => mkdtempSync(join(work, `${name}-`));

// git with a fixed identity, no user configuration, and tags signed with a throwaway SSH key; the tool inherits it
if (hasSshKeygen) {
    const key = join(work, 'tag-key');
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', key]);
    writeFileSync(join(work, 'allowed'), `test@example.invalid namespaces="git" ${readFileSync(`${key}.pub`, 'utf8')}`);
    const config = { 'gpg.format': 'ssh', 'user.signingkey': key, 'gpg.ssh.allowedSignersFile': join(work, 'allowed') };
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '3', GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' });
    for (const [i, [name, value]] of Object.entries(config).entries()) Object.assign(process.env, { [`GIT_CONFIG_KEY_${i}`]: name, [`GIT_CONFIG_VALUE_${i}`]: value });
}
export function git(cwd, ...args) {
    const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}

// ---- the release ----------------------------------------------------------------------------------------------------

const newKey = (keyId, slot) => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    return { keyId, slot, privateKey, publicKey: rawPublicKey(publicKey) };
};
export const REAL_KEY = newKey('il-2027-1', 'current');
export const TEST_KEY = newKey('test-trial', 'test');
export const OTHER_KEY = newKey('il-2027-1', 'current');
export const OTHER_TEST_KEY = newKey('test-trial', 'test');
export const OLD_KEY = newKey('il-2026-9', 'current');

const NOTES = { en: 'The first release.', de: 'Die erste Version.' };
export const PAGE = 'The first release.\n\nMore in the [README](https://github.com/ItemLogistics/ItemLogistics/blob/v1.0.0/README.md).\n\n## Deutsch\n\nDie erste Version.\n';
const SOURCE_BYTES = archive('sources', [{ name: 'README', data: Buffer.from('the sources') }]);
const at = (path) => new URL(`../../${path}`, import.meta.url);

/** A repository with two commits and the signed tag on the second one. page: what docs/releases has; before: the key of a release v0.9.0. */
export function repository({ page = PAGE, message = 'The release', sourceHash = sha256(SOURCE_BYTES), before } = {}) {
    const repo = folder('repo');
    git(repo, 'init', '-q', '-b', 'master');
    const write = (path, text) => {
        mkdirSync(join(repo, path, '..'), { recursive: true });
        writeFileSync(join(repo, path), text);
    };
    const keys = ({ keyId, publicKey }) => write('server/src/update/trusted-keys.ts', readFileSync(at('server/src/update/trusted-keys.ts'), 'utf8')
        .replace(/^( *)current: .*$/m, `$1current: { keyId: '${keyId}', publicKey: '${publicKey}' },`).replace(/^( *)next: .*$/m, '$1next: null,'));
    write('README.md', 'The project\n');
    if (before) keys(before);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'The first commit');
    if (before) git(repo, 'tag', '-s', '-m', 'ItemLogistics 0.9.0', 'v0.9.0');
    write('NOTICES.md', `The source code is in \`${SOURCES}\` (SHA-256\n\`${sourceHash}\`).\n`);
    keys(REAL_KEY);
    write(`docs/releases/${VERSION}.md`, page);
    for (const [lang, note] of Object.entries(NOTES)) write(`docs/releases/${VERSION}.${lang}.txt`, `${note}\n`);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', message);
    git(repo, 'tag', '-s', '-m', `ItemLogistics ${VERSION}`, TAG);
    return repo;
}

/**
 * The folder with the five files of a repository's tag. trusted: the keys of the updater in the package, by: the key that signs,
 * notes: those in the signed manifest, says: other fields of both manifests, inside: other files VERSION and COMMIT in the
 * package. The updater is the real code with other keys.
 */
export function files(repo, { trusted = [REAL_KEY], by = REAL_KEY, notes = NOTES, says = {}, inside = {} } = {}) {
    const commit = git(repo, 'rev-parse', `${TAG}^{commit}`);
    const tree = folder('tree');
    mkdirSync(join(tree, 'app/node'), { recursive: true });
    const put = (path, text, mode) => writeFileSync(join(tree, 'app', path), text, { mode });
    for (const [name, text] of Object.entries({ VERSION, COMMIT: commit, ...inside })) put(name, `${text}\n`, 0o644);
    put('node/node', `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, 0o755);
    put('node/update.mjs', `import { run } from ${JSON.stringify(at('server/src/update/cli.ts').href)};
import { makeKeys } from ${JSON.stringify(at('server/src/update/keys.ts').href)};
const keys = makeKeys(${JSON.stringify(trusted.map(({ keyId, slot, publicKey }) => ({ keyId, slot, publicKey })))});
const io = { out: (line) => process.stdout.write(line + '\\n'), err: (line) => process.stderr.write(line + '\\n') };
process.exitCode = await run(process.argv.slice(2), { keys, root: '/nonexistent', io });\n`, 0o644);
    const dir = folder('files');
    const packed = spawnSync('tar', ['-C', tree, '--sort=name', '--format=pax', '--mtime=@1700000000', '--owner=0', '--group=0', '--numeric-owner', '-czf', join(dir, PACKAGE), 'app']);
    assert.equal(packed.status, 0, String(packed.stderr));
    const bytes = readFileSync(join(dir, PACKAGE));
    const fields = { version: VERSION, commit, minFromVersion: VERSION, name: PACKAGE, size: bytes.length, sha256: sha256(bytes), unpackedSize: 99, ...says };
    writeFileSync(join(dir, `${PACKAGE}.sha256`), `${sha256(bytes)}  ${PACKAGE}\n`);
    writeFileSync(join(dir, `${PACKAGE}.manifest.json`), manifestText(fields));
    const manifest = manifestText({ ...fields, notes });
    writeFileSync(join(dir, `${PACKAGE}.sig.json`), JSON.stringify({ manifest, keyId: by.keyId, sig: sign(null, Buffer.from(manifest), by.privateKey).toString('base64') }));
    writeFileSync(join(dir, SOURCES), SOURCE_BYTES);
    return dir;
}

/** A copy of a folder with files changed: name to new content, or null to take it away. */
export function changed(dir, changes) {
    const copy = folder('changed');
    cpSync(dir, copy, { recursive: true });
    for (const [name, content] of Object.entries(changes)) {
        if (content === null) rmSync(join(copy, name));
        else writeFileSync(join(copy, name), content);
    }
    return copy;
}

// ---- the two sites --------------------------------------------------------------------------------------------------

const listen = async (handler) => {
    const server = createServer((req, res) => handler(req, res).catch((error) => {
        res.writeHead(599);
        res.end(String(error.stack));
    }));
    // Node closes a connection that rests for 5 s. On a busy computer that met the next request on it, which then failed with ECONNRESET
    server.keepAliveTimeout = 10 * 60e3;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    after(() => {
        server.closeAllConnections();
        server.close();
    });
    return `http://127.0.0.1:${server.address().port}`;
};

/**
 * A pretended site with its releases. calls: every request; cut(call): true breaks the connection at that request; store(data): the
 * bytes it keeps of a file, answer: what it says to every request in place of its own answer (a function of the request); private,
 * immutable and tags as the site shows them. GitHub hands its files out from a second server, which must not get the token.
 */
export async function site(kind, { token = `${kind}-secret`, repo = 'o/r' } = {}) {
    const forgejo = kind === 'forgejo';
    const me = { kind, token, repo, releases: [], calls: [], cut: () => false, store: (data) => data, answer: null, private: false, immutable: true, tags: {} };
    let id = 100;
    const storage = await listen(async (req, res) => {
        assert.equal(req.headers.authorization, undefined, 'the token went to another server');
        res.end(me.releases.flatMap((r) => r.assets).find((a) => a.id === Number(req.url.slice(1))).data);
    });
    const origin = await listen(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const { pathname, searchParams } = new URL(req.url, 'http://x');
        const path = pathname.replace(forgejo ? `/api/v1/repos/${repo}` : /^\/api\/(v3|uploads)\/repos\/o\/r/, '');
        const call = `${req.method} ${path}`;
        me.calls.push(call);
        if (me.cut(call)) return res.destroy();
        const send = (status, value) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(value === undefined ? '' : JSON.stringify(value, (key, v) => (key === 'data' ? undefined : v)));
        };
        if (!req.headers['user-agent']) return send(403, { message: 'no user agent' });
        if (me.answer) {
            res.writeHead(400);
            return res.end(me.answer(req));
        }
        const signedIn = req.headers.authorization === `${forgejo ? 'token' : 'Bearer'} ${token}`;
        if (req.headers.authorization !== undefined && !signedIn) return send(401, { message: `wrong: ${req.headers.authorization}` });
        if (!signedIn && (me.private || req.method !== 'GET')) return send(404, { message: 'not found' });
        const seen = me.releases.filter((r) => signedIn || !r.draft);
        const page = (list) => send(200, Number(searchParams.get('page')) > 1 ? [] : list);
        let m;
        if (path === '' && !forgejo) return send(200, { private: me.private });
        if (path === '/immutable-releases') return me.immutable ? send(200, { enabled: true, enforced_by_owner: false }) : send(404, { message: 'not found' });
        if ((m = /^\/tags\/(.+)$/.exec(path))) return me.tags[m[1]] ? send(200, { name: m[1], commit: { sha: me.tags[m[1]] } }) : send(404, {});
        if ((m = /^\/releases\/tags\/(.+)$/.exec(path))) {
            const found = seen.find((r) => r.tag_name === m[1] && !r.draft);
            return found ? send(200, found) : send(404, {});
        }
        if (path === '/releases' && req.method === 'GET') return page(seen);
        if (path === '/releases') {
            me.releases.push({ id: id++, assets: [], ...JSON.parse(body) });
            return send(201, me.releases.at(-1));
        }
        const release = me.releases.find((r) => r.id === Number(/^\/releases\/(\d+)/.exec(path)?.[1]));
        if (release && /^\/releases\/\d+$/.test(path) && req.method === 'PATCH') return send(200, Object.assign(release, JSON.parse(body)));
        if (release && path.endsWith('/assets') && req.method === 'GET') return forgejo ? send(200, release.assets) : page(release.assets);
        if (release && path.endsWith('/assets')) {
            let data = body;
            if (forgejo) data = Buffer.from(await (await new Response(body, { headers: { 'Content-Type': req.headers['content-type'] } }).formData()).get('attachment').arrayBuffer());
            else assert.equal(pathname.startsWith('/api/uploads/'), true, 'a file goes to the address for files');
            me.attach(release, searchParams.get('name'), me.store(data));
            return send(201, release.assets.at(-1));
        }
        if ((m = /\/assets\/(\d+)$/.exec(path))) {
            const holder = me.releases.find((r) => r.assets.some((a) => a.id === Number(m[1])));
            if (req.method === 'DELETE') {
                assert.equal(holder.draft, true, 'a file of a published release was deleted');
                holder.assets = holder.assets.filter((a) => a.id !== Number(m[1]));
                return send(204);
            }
            assert.equal(req.headers.accept, 'application/octet-stream');
            res.writeHead(302, { Location: `${storage}/${m[1]}` });
            return res.end();
        }
        if ((m = /^\/attachments\/(\d+)$/.exec(path))) {
            const asset = seen.flatMap((r) => r.assets).find((a) => a.id === Number(m[1]));
            return asset ? res.end(asset.data) : send(404, {});
        }
        return send(404, { message: `no ${call}` });
    });
    me.attach = (release, name, data) => release.assets.push({ id: id++, name, size: data.length, state: 'uploaded', data, ...(forgejo && { browser_download_url: `${origin}/attachments/${id - 1}` }) });
    me.url = `${origin}/${repo}`;
    return me;
}

/** Forgejo with the draft that CI leaves for the tag of a repository: the first three files of the folder. */
export async function forgejoWithDraft(repo, dir) {
    const me = await site('forgejo');
    me.tags[TAG] = git(repo, 'rev-parse', `${TAG}^{commit}`);
    me.releases.push({ id: 7, tag_name: TAG, name: 'x', body: 'made by CI', draft: true, prerelease: false, assets: [] });
    for (const name of NAMES.slice(0, 3)) me.attach(me.releases[0], name, readFileSync(join(dir, name)));
    return me;
}

/** GitHub, public and with nothing in it; bare is the folder of its git side. */
export async function emptyGitHub() {
    const me = await site('github');
    me.bare = folder('github');
    git(me.bare, 'init', '-q', '--bare', '-b', 'master');
    me.refs = () => git(me.bare, 'for-each-ref', '--format=%(refname) %(objectname)');
    return me;
}
