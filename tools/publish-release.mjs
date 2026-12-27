// Publishes a signed release, one site at a time: Forgejo first, then the mirror on GitHub (docs/update-signing.md, section 4).
// It runs on the maintainer's computer. Without --go it only checks and shows what it would do.
//
//   node tools/publish-release.mjs <version> --dir <folder>                 checks the files and both sites
//   node tools/publish-release.mjs <version> --dir <folder> --go forgejo    attaches signature and source archive, publishes
//   node tools/publish-release.mjs <version> --dir <folder> --go github     pushes master and the tag, attaches, publishes
//
// <folder> holds the five files of the release: the package, its .sha256 and .manifest.json as CI left them on the draft, the
// .sig.json (tools/sign-update.mjs) and the source archive of the barcode reader (tools/source-archive.mjs).
// The tokens come from FORGEJO_TOKEN and GITHUB_TOKEN, or from files named with --forgejo-token-file and --github-token-file.
// They are never printed. GitHub needs a token that may read the settings of the repository, and git an SSH key for the push.
//
// Checked before anything is sent: the tag (signed, the commit of the manifest), the signature with the updater of the package,
// the checksum, the two short notes and the text of docs/releases at that commit, and the source archive against NOTICES.md.
// GitHub gets master up to the commit of the release and this one tag, never by force. A second run after a break goes on.
//
// --trial with --forgejo <address> and --github <address> is for a rehearsal: it refuses the repositories of the project and a
// release signed with a real key, and takes private repositories. --repo <folder> is another clone than the one of this tool.
// --release-drops-signing-key is for the emergency rotation (section 5), as in tools/sign-update.mjs: the release is signed with a
// key it no longer trusts itself, so the releases it updates must trust that key.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { committedKeys, compareKeys, listKeys } from '../.forgejo/scripts/check-trusted-keys.mjs';
import { makeKeys, parseTrustedKeysSource, slotEntries } from '../server/src/update/keys.ts';
import { assetName, compareVersions, isVersion, manifestText } from '../server/src/update/rules.ts';
import { checkSigned, parseManifest, parseSignedFile } from '../server/src/update/verify.ts';
import { readPackage } from './compare-packages.mjs';
import { isReal, place, REAL, Site } from './release-sites.mjs';

const TOOL_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'usage: publish-release.mjs <version> --dir <folder> [--go forgejo|github] [--forgejo-token-file <file>] '
    + '[--github-token-file <file>] [--repo <folder>] [--release-drops-signing-key] [--trial --forgejo <address> --github <address> [--github-git <address>]]';

const fail = (message) => {
    throw new Error(message);
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function options(args) {
    const result = { positional: [] };
    const known = ['dir', 'go', 'repo', 'forgejo', 'github', 'github-git', 'forgejo-token-file', 'github-token-file'];
    for (let i = 0; i < args.length; i++) {
        const name = args[i].slice(2);
        if (!args[i].startsWith('--')) result.positional.push(args[i]);
        else if (args[i] === '--trial' || args[i] === '--release-drops-signing-key') result[name] = true;
        else if (!known.includes(name) || result[name] !== undefined || i + 1 >= args.length || args[i + 1].startsWith('--')) fail(`${args[i]} is unknown, given twice or has no value\n${USAGE}`);
        else result[name] = args[++i];
    }
    if (result.positional.length !== 1 || !isVersion(result.positional[0]) || !result.dir) fail(USAGE);
    if (result.go !== undefined && !['forgejo', 'github'].includes(result.go)) fail(`--go needs the word forgejo or github behind it\n${USAGE}`);
    return result;
}

// ---- git ------------------------------------------------------------------------------------------------------------

const gitRun = (repo, args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

function git(repo, args, what) {
    const result = gitRun(repo, args);
    if (result.status !== 0) fail(`${what}: ${(result.stderr || result.stdout || String(result.error)).trim()}`);
    return result.stdout;
}

const fileAt = (repo, commit, path) => git(repo, ['show', `${commit}:${path}`], `${path} of the commit ${commit.slice(0, 8)} cannot be read`);

// ---- the texts ------------------------------------------------------------------------------------------------------

/** What is wrong with a text for the pages of both sites: a bare number means another issue on each, a relative link leads nowhere. */
export function textProblems(markdown) {
    const problems = [];
    if (markdown.trim() === '') problems.push('it is empty');
    const text = markdown.replace(/^(```|~~~)[^]*?^\1.*$/gm, '').replace(/`[^`\n]+`/g, '');
    const targets = [...text.matchAll(/\]\(\s*<?([^)\s>]*)/g), ...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?(\S+)/gm), ...text.matchAll(/\b(?:href|src)\s*=\s*["']?([^"'\s>]*)/gi)];
    for (const [, target] of targets) if (!/^https:\/\/[^/]/.test(target)) problems.push(`the link "${target}" has no full address`);
    const plain = text.replace(/https?:\/\/[^\s)>"']+/g, '');
    for (const [number] of plain.matchAll(/(?:[\w./-]*#|\bGH-)\d+/gi)) problems.push(`the number "${number}" means another issue on each site; write its full address`);
    for (const [name] of plain.matchAll(/(?<![\w@.])@\w[\w-]*/g)) problems.push(`"${name}" would call an account of that name`);
    return problems;
}

/** Commits whose text would close an issue of GitHub with the same number. */
export function closingWords(log) {
    return log.split('\0').filter(Boolean).flatMap((entry) => {
        const found = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:[\w.-]+\/[\w.-]+)?#\d+/i.exec(entry.slice(41));
        return found ? [`${entry.slice(0, 8)} says "${found[0].replace(/\s+/g, ' ')}"`] : [];
    });
}

/** The text of the release page: docs/releases/<version>.md, then checksum, key and the other site. */
/**
 * The text with each paragraph on one line. Both sites show a line end within a paragraph of a release as a new line, unlike in a file, so
 * a wrapped text would break in the middle of its sentences. Code, tables, headings and a break that is meant (two spaces or a \\) stay.
 */
export function onePerLine(markdown) {
    const alone = /^\s*(#{1,6} |\||>|<|([-*_] *){3,}$)/, item = /^\s*([-*+]|\d+[.)]) /;
    const lines = [];
    let code = null, open = false;
    for (const line of markdown.split('\n')) {
        const fence = /^\s*(```|~~~)/.exec(line)?.[1];
        const inCode = code !== null || fence !== undefined;
        if (fence !== undefined && (code === null || code === fence)) code = code === null ? fence : null;
        const plain = !inCode && line.trim() !== '' && !alone.test(line);
        if (open && plain && !item.test(line)) lines[lines.length - 1] += ` ${line.trimStart()}`;
        else lines.push(line);
        open = plain && !/( {2}|\\)$/.test(line);
    }
    return lines.join('\n');
}

const pageText = (release, other) => `${onePerLine(release.text.trim())}

---

SHA-256 of \`${release.packageName}\`:

\`\`\`text
${release.sha256}
\`\`\`

Signed with the key \`${release.key.keyId}\`, fingerprint \`${release.key.fingerprint}\`.

The same files on ${other.name}: ${other.url}/releases/tag/${release.tag}
`;

// ---- the release on this computer -----------------------------------------------------------------------------------

const slotsAt = (repo, commit) => parseTrustedKeysSource(fileAt(repo, commit, 'server/src/update/trusted-keys.ts'));

/** For an emergency rotation: the key of the signature as every release trusts it that this one updates, by their signed tags. */
function keyBefore({ repo, manifest, sigFile }) {
    const versions = git(repo, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/tags'], 'the tags cannot be read').split('\n')
        .filter((tag) => tag.startsWith('v') && isVersion(tag.slice(1))).map((tag) => tag.slice(1))
        .filter((v) => compareVersions(v, manifest.minFromVersion) >= 0 && compareVersions(v, manifest.version) < 0);
    if (versions.length === 0) fail(`--release-drops-signing-key: there is no release from ${manifest.minFromVersion} on that ${manifest.version} could update`);
    const keys = versions.map((v) => {
        git(repo, ['verify-tag', `v${v}`], `git verify-tag v${v} failed`);
        try {
            return checkSigned(sigFile, makeKeys(slotEntries(slotsAt(repo, `v${v}`)))).key;
        } catch (error) {
            return fail(`v${v} would refuse this release: ${error.message}`);
        }
    });
    return keys[0];
}

/** The updater of the package trusts the keys of the commit and accepts the signature. dropped: the key it no longer trusts. */
function askUpdater({ entries, path, slots, keyId, trial, dropped }) {
    const work = mkdtempSync(join(tmpdir(), 'publish-release-'));
    try {
        for (const name of ['node', 'update.mjs']) {
            const entry = entries.get(`app/node/${name}`);
            if (entry?.kind !== 'file') fail(`the package has no app/node/${name}`);
            writeFileSync(join(work, name), entry.data, { mode: 0o700 });
        }
        const [node, updater] = [join(work, 'node'), join(work, 'update.mjs')];
        const keys = listKeys(updater, node);
        if (dropped) {
            // It has to refuse this signature; keyBefore has checked it with the keys of the installed updaters
            compareKeys(keys, committedKeys(slots));
            return dropped;
        }
        const key = keys.find((k) => k.keyId === keyId) ?? fail(`the updater of the package does not trust the key ${keyId}`);
        if (!trial) compareKeys(keys, committedKeys(slots));
        else if (key.slot !== 'test') fail(`--trial: the release is signed with ${keyId}, a real key; its files could be those of the release`);
        const verified = spawnSync(node, [updater, 'verify', path], { encoding: 'utf8', env: {} });
        if (verified.status !== 0) fail(`the updater of the package refuses the release: ${(verified.stderr || String(verified.error)).trim()}`);
        return key;
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

/** Checks everything that is on this computer and returns the release. */
export function checkRelease({ version, dir, repo, trial, drops = false }) {
    const tag = `v${version}`;
    git(repo, ['verify-tag', tag], `git verify-tag ${tag} failed: there is no such tag, it is not signed or its signature does not verify`);
    const commit = git(repo, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], `no tag ${tag}`).trim();
    const tagObject = git(repo, ['rev-parse', '--verify', `refs/tags/${tag}`], `no tag ${tag}`).trim();

    const packageName = assetName(version);
    const sourceEntry = [...fileAt(repo, commit, 'NOTICES.md').matchAll(/`(zbar-wasm-[\d.]+-source\.tar\.gz)`[^`]*SHA-256[^`]*`([0-9a-f]{64})`/g)];
    if (sourceEntry.length !== 1) fail('NOTICES.md does not name the source archive of the barcode reader with its SHA-256 once');
    const [[, sourceName, sourceHash]] = sourceEntry;
    const read = (name) => {
        try {
            return readFileSync(join(dir, name));
        } catch (error) {
            return fail(`${join(dir, name)} cannot be read (${error.code ?? error.message})`);
        }
    };
    const names = [packageName, `${packageName}.sha256`, `${packageName}.manifest.json`, `${packageName}.sig.json`, sourceName];
    const files = new Map(names.map((name) => [name, read(name)]));
    const text = (ending) => files.get(`${packageName}${ending}`).toString('utf8');

    // The signed manifest: of this tag and these bytes, with both notes, and the unsigned one of CI but for the notes
    const signed = parseSignedFile(text('.sig.json'));
    const manifest = parseManifest(signed.manifest);
    const slots = slotsAt(repo, commit);
    const own = slotEntries(slots);
    const keeps = own.some((k) => k.keyId === signed.keyId);
    if (drops && keeps) fail(`${tag} trusts ${signed.keyId}, the key that signed it; --release-drops-signing-key is only for a release that does not`);
    if (!trial && !drops) {
        if (!keeps) fail(`${tag} does not trust ${signed.keyId}, the key that signed it. Only for an emergency rotation (docs/update-signing.md, section 5) pass --release-drops-signing-key.`);
        checkSigned(text('.sig.json'), makeKeys(own));
    }
    const dropped = drops ? keyBefore({ repo, manifest, sigFile: text('.sig.json') }) : undefined;
    if (manifest.version !== version || manifest.commit !== commit) fail(`the manifest is of ${manifest.version} and the commit ${manifest.commit}, but ${tag} is ${commit}`);
    const bytes = files.get(packageName);
    const hash = sha256(bytes);
    if (bytes.length !== manifest.file.size || hash !== manifest.file.sha256) fail(`${packageName} is not the file that the signed manifest names`);
    if (text('.sha256') !== `${hash}  ${packageName}\n`) fail(`${packageName}.sha256 is not the checksum of the package`);
    const unsigned = manifestText({ version, commit, minFromVersion: manifest.minFromVersion, name: packageName, size: bytes.length, sha256: hash, unpackedSize: manifest.file.unpackedSize });
    if (text('.manifest.json') !== unsigned) fail(`${packageName}.manifest.json does not say the same as the signed manifest`);
    for (const lang of ['en', 'de']) {
        if (manifest.notes[lang].trim() === '') fail(`the signed manifest has no notes (${lang}); sign again with --notes-en and --notes-de`);
        const path = `docs/releases/${version}.${lang}.txt`;
        // The signing tool of the test builds writes notes of its own
        if (!trial && manifest.notes[lang] !== fileAt(repo, commit, path).trimEnd()) fail(`the notes (${lang}) in the signed manifest are not those of ${path}`);
    }

    let entries;
    try {
        entries = readPackage(bytes);
    } catch (error) {
        fail(`${packageName}: ${error.message}`);
    }
    for (const [name, expected] of [['VERSION', version], ['COMMIT', commit]]) {
        if (entries.get(`app/${name}`)?.data.toString('utf8') !== `${expected}\n`) fail(`app/${name} in the package is not ${expected}`);
    }
    const key = askUpdater({ entries, path: join(dir, packageName), slots, keyId: signed.keyId, trial, dropped });

    if (sha256(files.get(sourceName)) !== sourceHash) fail(`${sourceName} has the SHA-256 ${sha256(files.get(sourceName))}, but NOTICES.md names ${sourceHash}`);
    const page = fileAt(repo, commit, `docs/releases/${version}.md`);
    const problems = textProblems(page);
    if (problems.length > 0) fail(`docs/releases/${version}.md: ${problems.join('; ')}`);
    return { version, tag, tagObject, commit, repo, packageName, files, fromCi: names.slice(0, 3), sha256: hash, key, text: page };
}

// ---- Forgejo --------------------------------------------------------------------------------------------------------

async function checkForgejo(release, site) {
    const tag = await site.call('GET', `/tags/${release.tag}`) ?? fail(`Forgejo has no tag ${release.tag}`);
    if (tag.commit?.sha !== release.commit) fail(`${release.tag} is ${tag.commit?.sha} on Forgejo, but ${release.commit} here`);
    return await site.release(release.tag) ?? fail(`Forgejo has no draft for ${release.tag}; release.yml makes it`);
}

async function toForgejo(release, site, other, log) {
    const found = await checkForgejo(release, site);
    await site.bring(found, release.files, { fixed: release.fromCi, log });
    if (!found.draft) return log(`Forgejo: ${release.tag} is published with all files, nothing to do: ${site.url}/releases/tag/${release.tag}`);
    await site.call('PATCH', `/releases/${found.id}`, { name: `ItemLogistics ${release.version}`, body: pageText(release, other), draft: false, prerelease: false });
    return log(`Forgejo: published ${site.url}/releases/tag/${release.tag}`);
}

// ---- GitHub ---------------------------------------------------------------------------------------------------------

/** What GitHub has, or why it cannot take the release: { found, push, warnings }. */
async function checkGitHub(release, site, forgejo, trial) {
    const repository = await site.call('GET', '') ?? fail(`GitHub has no ${site.repo}, or the token may not see it`);
    if (repository.private !== false && !trial) fail(`${site.repo} is private on GitHub`);
    if ((await site.call('GET', '/immutable-releases'))?.enabled !== true) fail(`the immutable releases of ${site.repo} are off on GitHub, or the token may not read that setting`);

    // Forgejo as a visitor sees it, without the token
    const first = await forgejo.call('GET', `/releases/tags/${release.tag}`, undefined, { anonymous: !(trial && forgejo.hasToken) });
    const there = new Map((first?.assets ?? []).map((asset) => [asset.name, asset.size]));
    if (first === null || first.draft || [...release.files].some(([name, data]) => there.get(name) !== data.length)) {
        fail(`${release.tag} is not public on Forgejo with all its files yet; --go forgejo comes first`);
    }

    const refs = new Map(git(release.repo, ['ls-remote', site.git, 'refs/heads/master', `refs/tags/${release.tag}`], 'git cannot read the repository on GitHub')
        .split('\n').filter(Boolean).map((line) => line.split('\t').reverse()));
    const [master, tag] = [refs.get('refs/heads/master'), refs.get(`refs/tags/${release.tag}`)];
    if (tag !== undefined && tag !== release.tagObject) fail(`GitHub has another tag ${release.tag} (${tag}); it is never replaced`);
    if (master !== undefined && gitRun(release.repo, ['merge-base', '--is-ancestor', master, release.commit]).status !== 0) {
        fail(`master on GitHub (${master}) is not a commit before ${release.tag}. Nothing is ever forced: find out where it comes from.`);
    }
    const warnings = master === undefined || master === release.commit ? []
        : closingWords(git(release.repo, ['log', '-z', '--format=%H %B', `${master}..${release.commit}`], 'the new commits cannot be read'));
    return { found: await site.release(release.tag), push: master !== release.commit || tag === undefined, warnings };
}

async function toGitHub(release, site, forgejo, { trial, log }) {
    const { found, push, warnings } = await checkGitHub(release, site, forgejo, trial);
    for (const line of warnings) log(`warning: the commit ${line}, which would close an issue on GitHub`);
    if (push) {
        // By name, without force and without any other tag, both or none
        git(release.repo, ['-c', 'push.followTags=false', 'push', '--atomic', '--no-follow-tags', site.git,
            `${release.commit}:refs/heads/master`, `refs/tags/${release.tag}:refs/tags/${release.tag}`], 'the push to GitHub failed');
        log(`GitHub: pushed master (${release.commit}) and ${release.tag}`);
    }
    const fields = { name: `ItemLogistics ${release.version}`, body: pageText(release, forgejo), prerelease: false };
    const draft = found ?? await site.call('POST', '/releases', { tag_name: release.tag, ...fields, draft: true });
    await site.bring(draft, release.files, { log });
    if (!draft.draft) return log(`GitHub: ${release.tag} is published with all files, nothing to do: ${site.url}/releases/tag/${release.tag}`);
    await site.call('PATCH', `/releases/${draft.id}`, { ...fields, draft: false, make_latest: 'true' });
    return log(`GitHub: published ${site.url}/releases/tag/${release.tag}`);
}

// ---- the command ----------------------------------------------------------------------------------------------------

/** One run; true when everything it checked is in order. real: the addresses of the project, others only in the tests. */
export async function main(args, { log = console.log, env = process.env, real = { forgejo: place('forgejo', REAL.forgejo), github: place('github', REAL.github) } } = {}) {
    const o = options(args);
    const trial = o.trial === true;
    if (trial !== (o.forgejo !== undefined && o.github !== undefined) || !trial && (o.forgejo ?? o.github ?? o['github-git'])) {
        fail('--trial needs --forgejo <address> and --github <address>; without it the addresses are fixed');
    }
    const drops = o['release-drops-signing-key'] === true;
    if (trial && drops) fail('--trial and --release-drops-signing-key do not go together: a test key is in no release');
    if (trial && [o.forgejo, o.github, o['github-git'] ?? ''].some(isReal)) fail('--trial refuses the repositories of the project');
    const places = trial ? { forgejo: place('forgejo', o.forgejo), github: place('github', o.github, o['github-git']) } : real;
    const site = (kind) => {
        const file = o[`${kind}-token-file`];
        const token = (file === undefined ? env[`${kind.toUpperCase()}_TOKEN`] : readFileSync(file, 'utf8'))?.trim();
        if (token && !/^[\x21-\x7e]+$/.test(token)) fail(`the token for ${kind} is not one word`);
        return new Site(places[kind], token || undefined);
    };

    const release = checkRelease({ version: o.positional[0], dir: resolve(o.dir), repo: resolve(o.repo ?? TOOL_REPO), trial, drops });
    log(`${release.tag} is ${release.commit}, signed with ${release.key.keyId} (fingerprint ${release.key.fingerprint})`);
    if (drops) log(`${release.tag} no longer trusts ${release.key.keyId}; the releases before it do`);
    log(`${release.packageName}: SHA-256 ${release.sha256}`);
    if (o.go === 'forgejo') return await toForgejo(release, site('forgejo'), places.github, log), true;
    if (o.go === 'github') return await toGitHub(release, site('github'), site('forgejo'), { trial, log }), true;

    // Only a look at both sites
    log(`the files:\n${[...release.files].map(([name, data]) => `    ${name} (${data.length} bytes)`).join('\n')}`);
    log(`the text for Forgejo, that for GitHub names ${places.forgejo.url} at its end:\n\n${pageText(release, places.github)}`);
    const look = async (name, check) => {
        try {
            log(`${name}: ${await check()}`);
            return true;
        } catch (error) {
            log(`${name}: not ready: ${error.message}`);
            return false;
        }
    };
    const ready = [
        await look('Forgejo', async () => {
            const forgejo = site('forgejo');
            const found = await checkForgejo(release, forgejo);
            await forgejo.compare(found, release.files, { fixed: release.fromCi });
            return found.draft ? 'the draft is there; --go forgejo completes and publishes it' : 'published with all files';
        }),
        await look('GitHub', async () => {
            const github = site('github');
            const { found, push, warnings } = await checkGitHub(release, github, site('forgejo'), trial);
            if (found) await github.compare(found, release.files);
            for (const line of warnings) log(`warning: the commit ${line}, which would close an issue on GitHub`);
            return found && !found.draft ? 'published with all files' : `--go github ${push ? `pushes master and ${release.tag}, then ` : ''}attaches the files and publishes`;
        }),
    ];
    return ready.every(Boolean);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        process.exitCode = await main(process.argv.slice(2)) ? 0 : 1;
    } catch (error) {
        console.error(`publish-release: ${error.message}`);
        process.exitCode = 1;
    }
}
