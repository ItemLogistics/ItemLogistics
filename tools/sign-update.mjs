// Signs a release for the offline updater, on the maintainer's machine (docs/update-signing.md; the plan's section
// 3.4). The private key never leaves that machine and is stored encrypted with a passphrase (scrypt, AES-256-GCM).
//
//   node tools/sign-update.mjs keygen <keyId> --out <file>        a new key, e.g. il-2027-1; prints its public line
//   node tools/sign-update.mjs pubkey --key <file>                that line again, no passphrase needed
//   node tools/sign-update.mjs sign --key <file> --tag v<version> --dir <folder>
//                                   [--notes-en <file>] [--notes-de <file>] [--ledger <file>] [--repo <dir>]
//                                   [--release-drops-signing-key]
//
// sign takes the draft release's files the maintainer copied into <folder> (the tar.gz and its .manifest.json; it
// downloads nothing) and refuses unless: `git verify-tag` passes, the tag is the version of its commit, the manifest
// names that commit, version and the commit's .forgejo/min-from-version, the tar.gz has the manifest's size and
// sha256, the ledger (default: signed-versions.txt beside the key) has no version as new or newer (its lines from before
// 1.0, with a date as the version, stay in the file and are skipped), the tagged commit trusts a real key and also the
// signing key (--release-drops-signing-key overrides only that, for an emergency rotation), and every signed release from
// minFromVersion on trusts the signing key. Then it fills in the notes with the same manifestText as CI, signs those
// bytes, adds the version to the ledger and writes <folder>/<package>.sig.json.
// The passphrase is read from the terminal without echo; without a terminal, one line per question from stdin.
// Needs Node 24 or newer (it imports the TypeScript rules of the updater) and git.
import { spawnSync } from 'node:child_process';
import {
    createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, scryptSync,
    sign as signBytes,
} from 'node:crypto';
import {
    closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync,
    writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprintOf, makeKeys, parseTrustedKeysSource, rawPublicKey, REAL_KEY_ID, slotEntries } from '../server/src/update/keys.ts';
import { assetName, compareVersions, isVersion, manifestText } from '../server/src/update/rules.ts';
import { checkPackage, checkSigned, MAX_SIG_FILE, parseManifest } from '../server/src/update/verify.ts';

const TOOL_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_FORMAT = 'itemlogistics-signing-key';
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
const MIN_PASSPHRASE = 12;
const MAX_NOTE = 1500;

const fail = (message) => {
    throw new Error(message);
};

// ---- passphrases ----------------------------------------------------------------------------------------------------

let stdinLines;
/** One passphrase: hidden from the terminal, or the next line of stdin when it is not a terminal. */
export async function askPassphrase(prompt) {
    if (!process.stdin.isTTY) {
        stdinLines ??= readFileSync(0, 'utf8').split('\n');
        if (stdinLines.length === 0 || (stdinLines.length === 1 && stdinLines[0] === '')) fail('no passphrase on stdin');
        return stdinLines.shift().replace(/\r$/, '');
    }
    return new Promise((done, reject) => {
        const input = process.stdin;
        let value = '';
        const finish = (error) => {
            input.setRawMode(false);
            input.pause();
            input.off('data', onData);
            process.stderr.write('\n');
            if (error) reject(error); else done(value);
        };
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\r' || ch === '\n') return finish();
                if (ch === '\u0003' || ch === '\u0004') return finish(new Error('cancelled'));
                if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
                else if (ch >= ' ') value += ch;
            }
        };
        process.stderr.write(prompt);
        input.setRawMode(true);
        input.setEncoding('utf8');
        input.on('data', onData);
        input.resume();
    });
}

// ---- the encrypted key file ------------------------------------------------------------------------------------------

const aad = (keyId, publicKey) => Buffer.from(`${KEY_FORMAT}/1/${keyId}/${publicKey}`);
const kdf = (passphrase, salt, { N, r, p }) =>
    scryptSync(passphrase.normalize('NFC'), salt, 32, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });

/** The key file's text: the private key as PKCS#8 DER, encrypted; keyId and public key bound in as authenticated data. */
export function encryptKey(privateKey, keyId, passphrase) {
    const publicKey = rawPublicKey(createPublicKey(privateKey));
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', kdf(passphrase, salt, SCRYPT), iv);
    cipher.setAAD(aad(keyId, publicKey));
    const data = Buffer.concat([cipher.update(privateKey.export({ format: 'der', type: 'pkcs8' })), cipher.final()]);
    return `${JSON.stringify({
        format: KEY_FORMAT, version: 1, keyId, publicKey,
        kdf: { name: 'scrypt', ...SCRYPT, salt: salt.toString('base64') },
        cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') },
        data: data.toString('base64'),
    }, null, 2)}\n`;
}

/** The public part of a key file, without the passphrase. */
export function readKeyFile(path) {
    let file;
    try {
        file = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        fail(`cannot read the key file ${path}: ${error.message}`);
    }
    if (file?.format !== KEY_FORMAT || file.version !== 1) fail(`${path} is not a signing key file of this tool`);
    if (!REAL_KEY_ID.test(file.keyId ?? '')) fail(`${path}: the key id "${file.keyId}" is not of the form il-<year>-<n>`);
    makeKeys([{ keyId: file.keyId, slot: 'current', publicKey: file.publicKey }]);
    const { N, r, p } = file.kdf ?? {};
    if (file.kdf?.name !== 'scrypt' || ![2 ** 14, 2 ** 15, 2 ** 16, 2 ** 17, 2 ** 18, 2 ** 19, 2 ** 20].includes(N) || r !== 8 || p !== 1) {
        fail(`${path}: unknown key derivation`);
    }
    if (file.cipher?.name !== 'aes-256-gcm') fail(`${path}: unknown cipher`);
    return file;
}

/** The private key; a wrong passphrase (or a changed file) fails the GCM check. */
export function decryptKey(file, passphrase) {
    const decipher = createDecipheriv('aes-256-gcm', kdf(passphrase, Buffer.from(file.kdf.salt, 'base64'), file.kdf),
        Buffer.from(file.cipher.iv, 'base64'));
    decipher.setAAD(aad(file.keyId, file.publicKey));
    decipher.setAuthTag(Buffer.from(file.cipher.tag, 'base64'));
    let der;
    try {
        der = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]);
    } catch {
        fail('wrong passphrase, or the key file was changed');
    }
    const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    if (rawPublicKey(createPublicKey(privateKey)) !== file.publicKey) fail('the key file\'s private and public key do not match');
    return privateKey;
}

const slotLine = (keyId, publicKey) => `current: { keyId: '${keyId}', publicKey: '${publicKey}' },`;

// ---- git ------------------------------------------------------------------------------------------------------------

function git(repo, args, what) {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    if (result.status !== 0) fail(`${what}: ${(result.stderr || result.stdout).trim()}`);
    return result.stdout;
}

const insideGitRepo = (dir) => spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).status === 0;

/** The slots of trusted-keys.ts at a commit or tag. */
const keysAt = (repo, ref) =>
    parseTrustedKeysSource(git(repo, ['show', `${ref}:server/src/update/trusted-keys.ts`], `cannot read the trusted keys of ${ref}`));

// ---- the ledger -----------------------------------------------------------------------------------------------------

/** A release from before 1.0: its line stays in the ledger and is skipped, never compared, its tag never asked for. */
const DATE_VERSION = /^\d{2}\.\d{4}\.\d{4}-[a-z]+$/;

/** The signed versions since 1.0: one line each, "<version> <commit> <sha256> <keyId>". */
export function readLedger(path) {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line, i) => {
        const [version, commit, sha256, keyId, ...rest] = line.split(' ');
        if (!(isVersion(version) || DATE_VERSION.test(version)) || !/^[0-9a-f]{40}$/.test(commit ?? '') || !/^[0-9a-f]{64}$/.test(sha256 ?? '') || !keyId || rest.length) {
            fail(`${path}, line ${i + 1}, is not "<version> <commit> <sha256> <keyId>": ${line}`);
        }
        return { version, commit, sha256, keyId };
    }).filter(({ version }) => isVersion(version));
}

/**
 * Appends one line and syncs it to the medium before the .sig.json exists, so no signature can be out without its
 * line. Returns how to take the line back: the ledger's size before, or null when this call created the file.
 */
function appendLedger(path, entry) {
    const created = !existsSync(path);
    const fd = openSync(path, 'a', 0o600);
    try {
        const before = fstatSync(fd).size;
        writeSync(fd, `${entry.version} ${entry.commit} ${entry.sha256} ${entry.keyId}\n`);
        fsyncSync(fd);
        return created ? null : before;
    } finally {
        closeSync(fd);
    }
}

/** Takes back the line appendLedger added: the old size again, or no file when there was none. */
function removeLedgerLine(path, before) {
    if (before === null) {
        unlinkSync(path);
        return;
    }
    const fd = openSync(path, 'r+');
    try {
        ftruncateSync(fd, before);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

// ---- commands -------------------------------------------------------------------------------------------------------

/** The options with a value (allowed) and without one (flags, then true); everything else is positional. */
function options(args, allowed, flags = []) {
    const result = { positional: [] };
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (!arg.startsWith('--')) {
            result.positional.push(arg);
            continue;
        }
        const name = arg.slice(2);
        if (flags.includes(name)) {
            result[name] = true;
            continue;
        }
        if (!allowed.includes(name) || i + 1 >= args.length) fail(`unknown option or missing value: ${arg}`);
        result[name] = args[++i];
    }
    return result;
}

async function keygen(args, log) {
    const o = options(args, ['out']);
    const [keyId] = o.positional;
    if (o.positional.length !== 1 || !REAL_KEY_ID.test(keyId)) {
        fail('usage: keygen <keyId> --out <file>; the key id is il-<year>-<n>, e.g. il-2027-1');
    }
    if (!o.out) fail('keygen needs --out <file>: a place outside any git repository, ideally an encrypted stick kept offline');
    const out = resolve(o.out);
    if (existsSync(out)) fail(`${out} exists; this tool never overwrites a key`);
    if (!existsSync(dirname(out))) fail(`the folder ${dirname(out)} does not exist`);
    if (insideGitRepo(dirname(out))) fail(`${dirname(out)} is inside a git repository; keep the private key out of every repository`);
    const passphrase = await askPassphrase(`passphrase for ${keyId} (at least ${MIN_PASSPHRASE} characters): `);
    if (passphrase.length < MIN_PASSPHRASE) fail(`the passphrase must have at least ${MIN_PASSPHRASE} characters`);
    if (await askPassphrase('the same passphrase again: ') !== passphrase) fail('the passphrases differ');
    const { privateKey } = generateKeyPairSync('ed25519');
    const text = encryptKey(privateKey, keyId, passphrase);
    writeFileSync(out, text, { flag: 'wx', mode: 0o600 });
    const { publicKey } = JSON.parse(text);
    log(`key ${keyId} written to ${out} (encrypted with the passphrase)`);
    log(`fingerprint ${fingerprintOf(publicKey)}`);
    log('its line for server/src/update/trusted-keys.ts (slot current; for a rotation, name it next):');
    log(`    ${slotLine(keyId, publicKey)}`);
    log('Back up the key file and the passphrase offline, apart from each other (docs/update-signing.md).');
}

function pubkey(args, log) {
    const o = options(args, ['key']);
    if (!o.key || o.positional.length) fail('usage: pubkey --key <file>');
    const file = readKeyFile(o.key);
    log(`fingerprint ${fingerprintOf(file.publicKey)}`);
    log(`    ${slotLine(file.keyId, file.publicKey)}`);
}

function readNotes(path) {
    if (!path) return '';
    const note = readFileSync(path, 'utf8').replace(/\s+$/, '');
    if (note.length > MAX_NOTE) fail(`${path} has ${note.length} characters; the notes take at most ${MAX_NOTE}`);
    return note;
}

async function sign(args, log) {
    const o = options(args, ['key', 'tag', 'dir', 'notes-en', 'notes-de', 'ledger', 'repo'], ['release-drops-signing-key']);
    if (!o.key || !o.tag || !o.dir || o.positional.length) {
        fail('usage: sign --key <file> --tag v<version> --dir <folder> [--notes-en <file>] [--notes-de <file>] '
            + '[--ledger <file>] [--repo <dir>] [--release-drops-signing-key]');
    }
    const repo = resolve(o.repo ?? TOOL_REPO);
    const version = o.tag.slice(1);
    if (!o.tag.startsWith('v') || !isVersion(version)) fail(`${o.tag} is not a release tag v<version>, such as v1.0.0`);
    const keyFile = readKeyFile(o.key);
    const ledgerPath = resolve(o.ledger ?? join(dirname(resolve(o.key)), 'signed-versions.txt'));

    // The tag: signed, and exactly the version of its commit.
    git(repo, ['verify-tag', o.tag], `git verify-tag ${o.tag} failed: the tag is not signed or its signature does not verify`);
    const commit = git(repo, ['rev-parse', '--verify', `${o.tag}^{commit}`], `no tag ${o.tag}`).trim();
    const stamp = spawnSync('sh', [join(TOOL_REPO, '.forgejo/scripts/release-version.sh'), commit], { cwd: repo, encoding: 'utf8' });
    if (stamp.status !== 0) fail(`the version of ${commit} cannot be told: ${stamp.stderr.trim()}`);
    if (stamp.stdout.trim() !== version) fail(`the version of ${commit} is ${stamp.stdout.trim()}, but the tag says ${version}`);

    // The manifest CI wrote, and the package: the tagged commit, its version and minimum, the real bytes.
    const name = assetName(version);
    const tarball = join(resolve(o.dir), name);
    let template;
    try {
        template = parseManifest(readFileSync(`${tarball}.manifest.json`, 'utf8'));
    } catch (error) {
        fail(`${tarball}.manifest.json: ${error.message}`);
    }
    if (template.version !== version) fail(`the manifest is for ${template.version}, the tag for ${version}`);
    if (template.commit !== commit) fail(`the manifest names the commit ${template.commit}, but ${o.tag} is ${commit}`);
    const minFrom = git(repo, ['show', `${commit}:.forgejo/min-from-version`], 'cannot read .forgejo/min-from-version').trim();
    if (template.minFromVersion !== minFrom) fail(`the manifest says minFromVersion ${template.minFromVersion}, the commit ${minFrom}`);
    try {
        await checkPackage(tarball, template);
    } catch (error) {
        fail(error.message);
    }

    // The ledger: only a newer version than every one signed so far.
    const ledger = readLedger(ledgerPath);
    const newest = ledger.reduce((max, e) => (max && compareVersions(max, e.version) >= 0 ? max : e.version), undefined);
    if (newest && compareVersions(version, newest) <= 0) {
        fail(`${ledgerPath} already has ${newest}: ${version} is not newer. Sign each release once, in order.`);
    }

    // Keys: the new release trusts real keys, among them the signing key (or the sites that install it could not
    // verify the next update signed with it), and every signed release it may update (from minFromVersion on) trusts
    // the signing key, or its sites could not verify this update.
    const own = slotEntries(keysAt(repo, commit));
    if (own.length === 0) fail(`${o.tag} trusts no signing key; its sites could never take a later update`);
    makeKeys(own);
    log(`${o.tag} trusts:`);
    for (const k of own) log(`    ${k.slot} ${k.keyId}, fingerprint ${fingerprintOf(k.publicKey)}`);
    const keepsKey = own.some((k) => k.keyId === keyFile.keyId && k.publicKey === keyFile.publicKey);
    if (!keepsKey && !o['release-drops-signing-key']) {
        fail(`${o.tag} does not trust ${keyFile.keyId}, the key that signs it: its sites could not verify a later update `
            + `signed with ${keyFile.keyId}. Keep the key in its current or next slot until the rotation is done `
            + '(docs/update-signing.md, section 5); only for an emergency rotation pass --release-drops-signing-key.');
    }
    if (!keepsKey) {
        log(`--release-drops-signing-key: ${o.tag} no longer trusts ${keyFile.keyId}; `
            + 'sign the releases after it with a key it lists above');
    }
    for (const entry of ledger.filter((e) => compareVersions(e.version, template.minFromVersion) >= 0)) {
        const trusted = slotEntries(keysAt(repo, `v${entry.version}`));
        if (!trusted.some((k) => k.keyId === keyFile.keyId && k.publicKey === keyFile.publicKey)) {
            fail(`v${entry.version} does not trust ${keyFile.keyId}, so its sites could not verify this update. `
                + 'Sign with a key it trusts, or raise .forgejo/min-from-version past it (docs/update-signing.md, rotation).');
        }
    }

    const text = manifestText({
        version, commit, minFromVersion: template.minFromVersion, name, size: template.file.size,
        sha256: template.file.sha256, unpackedSize: template.file.unpackedSize,
        notes: { en: readNotes(o['notes-en']), de: readNotes(o['notes-de']) },
    });
    const privateKey = decryptKey(keyFile, await askPassphrase(`passphrase for ${keyFile.keyId}: `));
    const sig = signBytes(null, Buffer.from(text, 'utf8'), privateKey).toString('base64');
    const sigJson = JSON.stringify({ manifest: text, keyId: keyFile.keyId, sig });
    if (Buffer.byteLength(sigJson) > MAX_SIG_FILE) fail(`the .sig.json would have more than ${MAX_SIG_FILE} bytes; shorten the notes`);
    // The same checks the updater runs, before anything is written.
    checkSigned(sigJson, makeKeys([{ keyId: keyFile.keyId, slot: 'current', publicKey: keyFile.publicKey }]));

    // The ledger line first: a crash after it leaves a line without a .sig.json (delete the line, sign again), never a
    // signature the ledger does not know. A .sig.json that cannot be written takes its line back.
    const out = `${tarball}.sig.json`;
    if (existsSync(out)) fail(`${out} exists; this tool never overwrites a signature`);
    const before = appendLedger(ledgerPath, { version, commit, sha256: template.file.sha256, keyId: keyFile.keyId });
    try {
        writeFileSync(out, sigJson, { flag: 'wx' });
    } catch (error) {
        // Not EEXIST: the file is this call's own, perhaps written in part (a full medium); it goes, so does the line.
        if (error.code !== 'EEXIST') rmSync(out, { force: true });
        removeLedgerLine(ledgerPath, before);
        fail(`cannot write ${out} (${error.code ?? error.message}); the ledger line for ${version} was removed again`);
    }
    log(`signed ${name} with ${keyFile.keyId}: ${out}`);
    log(`ledger ${ledgerPath}: ${version} added. Copy it to the backup medium. Attach nothing by hand: `
        + 'tools/publish-release.mjs completes and publishes the draft (docs/update-signing.md, section 4).');
}

export async function main(argv, log = (line) => console.log(line)) {
    const [command, ...args] = argv;
    if (command === 'keygen') return keygen(args, log);
    if (command === 'pubkey') return pubkey(args, log);
    if (command === 'sign') return sign(args, log);
    fail('usage: sign-update.mjs keygen <keyId> --out <file> | pubkey --key <file> '
        + '| sign --key <file> --tag v<version> --dir <folder> ...');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        await main(process.argv.slice(2));
    } catch (error) {
        console.error(`sign-update: ${error.message}`);
        process.exit(1);
    }
}
