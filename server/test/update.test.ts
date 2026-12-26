// The updater's checks (docs/offline-updates.md, section 3.2) with throwaway keys: a genuine package passes, and every
// change to the package, the manifest or the signature, every key the updater does not trust and every version it
// must not take is refused at the right step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    builtInKeys, isTestBuild, makeKeys, parseTestKeys, parseTrustedKeysSource, slotEntries,
} from '../src/update/keys.ts';
import * as rules from '../src/update/rules.ts';
import { TRUSTED_KEYS } from '../src/update/trusted-keys.ts';
import {
    checkPackage, checkSigned, checkVersions, MAX_SIG_FILE, parseManifest, readSignedFile, UpdateRefused,
} from '../src/update/verify.ts';
import {
    changed, COMMIT, INSTALLED, MIN_FROM, newKey, signed, trust, VERSION, workFolder, writePackage,
} from './update-helpers.ts';

const current = newKey('il-2027-1');
const next = newKey('il-2027-2');
const keys = trust([current, 'current'], [next, 'next']);
const dir = workFolder();

/** Asserts that fn is refused at the given step with a message matching pattern. */
async function refused(fn: () => unknown, step: number, pattern: RegExp): Promise<void> {
    await assert.rejects(async () => fn(), (error: unknown) => {
        assert.ok(error instanceof UpdateRefused, String(error));
        assert.equal(error.step, step, error.message);
        assert.match(error.message, pattern);
        return true;
    });
}

test('a genuine package passes every check, signed with the current or the next key', async () => {
    const { path, manifest } = writePackage(dir);
    for (const key of [current, next]) {
        const result = checkSigned(signed(manifest, key), keys);
        assert.equal(result.key.keyId, key.keyId);
        assert.equal(result.manifest.version, VERSION);
        assert.equal(result.manifest.commit, COMMIT);
        assert.deepEqual(result.manifest.notes, { en: 'Fixes the scanner.', de: 'Behebt den Scanner.' });
        checkVersions(result.manifest, INSTALLED);
        await checkPackage(path, result.manifest);
    }
    assert.ok(Buffer.byteLength(signed(manifest, current)) < MAX_SIG_FILE);
});

test('a changed byte in the manifest, the signature or the package is refused', async () => {
    const { path, manifest } = writePackage(dir, '1.10.1');
    const good = JSON.parse(signed(manifest, current)) as { manifest: string; keyId: string; sig: string };
    // The manifest with another sha256 digit: still valid in shape, so only the signature can catch it.
    const flipped = good.manifest.replace(/"sha256":"(.)/, (_, c: string) => `"sha256":"${c === 'a' ? 'b' : 'a'}`);
    assert.notEqual(flipped, good.manifest);
    await refused(() => checkSigned(JSON.stringify({ ...good, manifest: flipped }), keys), 2, /signature does not match/);
    const sig = Buffer.from(good.sig, 'base64');
    sig[10]! ^= 1;
    await refused(() => checkSigned(JSON.stringify({ ...good, sig: sig.toString('base64') }), keys), 2, /signature does not match/);

    const { manifest: parsed } = checkSigned(JSON.stringify(good), keys);
    const bytes = readFileSync(path);
    bytes[3]! ^= 1;
    writeFileSync(path, bytes);
    await refused(() => checkPackage(path, parsed), 5, /sha256 .* not the one the manifest names/);
    appendFileSync(path, 'x');
    await refused(() => checkPackage(path, parsed), 5, /has \d+ bytes, the manifest says/);
});

test('only a key compiled into the updater counts, never one named by the file', async () => {
    const { manifest } = writePackage(dir);
    const stranger = newKey('il-2027-9');
    await refused(() => checkSigned(signed(manifest, stranger), keys), 2, /il-2027-9, which this updater does not trust \(it trusts il-2027-1, il-2027-2\)/);
    // Another key under a trusted id.
    await refused(() => checkSigned(signed(manifest, stranger, 'il-2027-1'), keys), 2, /signature does not match/);
    await refused(() => checkSigned(signed(manifest, current), []), 2, /trusts no signing key/);
    // A test key only in a test build.
    const testKey = newKey('test-p2');
    await refused(() => checkSigned(signed(manifest, testKey), keys), 2, /does not trust/);
    assert.equal(checkSigned(signed(manifest, testKey), [...keys, ...trust([testKey, 'test'])]).key.slot, 'test');
});

test('product, platform and file name must be this product\'s', async () => {
    const { manifest } = writePackage(dir);
    const cases: [(m: rules.Manifest) => void, RegExp][] = [
        [(m) => { m.product = 'otherproduct'; }, /product "otherproduct"/],
        [(m) => { m.platform = 'linux-arm64'; }, /platform "linux-arm64"/],
        [(m) => { m.file.name = 'itemlogistics-1.10.0-linux-arm64.tar.gz'; }, /names the file/],
    ];
    for (const [change, pattern] of cases) {
        await refused(() => checkSigned(signed(changed(manifest, change), current), keys), 3, pattern);
    }
});

test('the version must be newer than the installed one, which must be at least minFromVersion', async () => {
    const { manifest } = writePackage(dir);
    const m = parseManifest(manifest);
    checkVersions(m, INSTALLED);
    checkVersions(m, MIN_FROM);
    await refused(() => checkVersions(m, VERSION), 4, /already installed/);
    await refused(() => checkVersions(m, '1.10.1'), 4, /older than the installed 1\.10\.1/);
    await refused(() => checkVersions(m, '0.9.0'), 4, /updates only from 1\.0\.0 or newer; this server runs 0\.9\.0/);
    await refused(() => checkVersions(m, 'dev'), 4, /not a release version/);
    // Neither a version from before 1.0 nor a build between releases takes an update.
    await refused(() => checkVersions(m, '26.1223.2006-il'), 4, /the installed version "26\.1223\.2006-il" is not a release version/);
    await refused(() => checkVersions(m, '1.9.1-dev.3.g0be5171e'), 4, /the installed version "1\.9\.1-dev\.3\.g0be5171e" is not a release version/);
    // The flags P3 brings: apply --reinstall and apply --allow-downgrade.
    checkVersions(m, VERSION, { reinstall: true });
    checkVersions(m, '1.10.1', { allowDowngrade: true });
    await refused(() => checkVersions({ ...m, minFromVersion: '1.10.7' }, INSTALLED), 4, /newer than the update/);
});

test('the shape is strict: unknown, missing or repeated fields, other spacing and oversize files are refused', async () => {
    const { manifest } = writePackage(dir);
    const good = signed(manifest, current);
    const g = JSON.parse(good) as Record<string, unknown>;
    const signedFiles: [string, RegExp][] = [
        [JSON.stringify({ ...g, extra: 1 }), /unknown fields: extra/],
        [JSON.stringify({ manifest: g.manifest, sig: g.sig }), /lacks the fields: keyId/],
        [JSON.stringify({ ...g, keyId: 'IL 2027' }), /keyId is not valid/],
        [JSON.stringify({ ...g, sig: 'AAAA' }), /signature is not valid/],
        [JSON.stringify([g]), /not a JSON object/],
        ['{"manifest":', /not JSON/],
        [JSON.stringify({ ...g, pad: 'x'.repeat(MAX_SIG_FILE) }), /bigger than 4096 bytes/],
    ];
    for (const [file, pattern] of signedFiles) await refused(() => checkSigned(file, keys), 1, pattern);

    const manifests: [string, RegExp][] = [
        [manifest.replace('"notes":', '"extra":true,"notes":'), /unknown fields: extra/],
        [manifest.replace('"unpackedSize":1000', '"unpackedSize":1000,"mode":1'), /file has unknown fields: mode/],
        [manifest.replace('"de":"Behebt den Scanner."', '"de":"x","fr":"y"'), /notes has unknown fields: fr/],
        [manifest.replace('{"format":1,', '{"format":1, '), /exact form/],
        [manifest.replace('{"format":1,', '{"format":1,"format":1,'), /exact form/],
        [manifest.replace('"format":1', '"format":2'), /format 2/],
        [manifest.replace(`"version":"${VERSION}"`, '"version":"1.10.1-dev.3.g0be5171e"'), /not a release version/],
        [manifest.replace(`"version":"${VERSION}"`, '"version":"26.1223.2006-il"'), /not a release version/],
        [manifest.replace('"size":', '"size":-'), /size is not a whole number/],
        [manifest.replace(COMMIT, 'C'.repeat(40)), /commit is not valid/],
        [manifest.replace('Fixes the scanner.', 'x'.repeat(1501)), /notes are too long/],
    ];
    for (const [text, pattern] of manifests) {
        assert.notEqual(text, manifest);
        await refused(() => checkSigned(signed(text, current), keys), 1, pattern);
    }
});

test('the .sig.json is read without following links, never from a FIFO, and at most 4 KB', async () => {
    const { manifest } = writePackage(dir);
    const file = join(dir, 'good.sig.json');
    writeFileSync(file, signed(manifest, current));
    assert.equal(checkSigned(await readSignedFile(file), keys).key.keyId, 'il-2027-1');
    symlinkSync(file, join(dir, 'link.sig.json'));
    await refused(() => readSignedFile(join(dir, 'link.sig.json')), 1, /symbolic link/);
    execFileSync('mkfifo', [join(dir, 'fifo.sig.json')]);
    await refused(() => readSignedFile(join(dir, 'fifo.sig.json')), 1, /not a regular file/);
    await refused(() => readSignedFile(dir), 1, /not a regular file/);
    await refused(() => readSignedFile(join(dir, 'missing')), 1, /does not exist/);
    writeFileSync(join(dir, 'big.sig.json'), 'x'.repeat(MAX_SIG_FILE + 1));
    await refused(() => readSignedFile(join(dir, 'big.sig.json')), 1, /bigger than 4096 bytes/);
    writeFileSync(join(dir, 'latin1.sig.json'), Buffer.from([0x7b, 0xe4, 0x7d]));
    await refused(() => readSignedFile(join(dir, 'latin1.sig.json')), 1, /not UTF-8/);
});

test('trusted keys: two real slots, test keys only with a test id, nothing twice', () => {
    // The committed file: as text (what the signing tool reads with git show) and as code agree.
    const source = readFileSync(new URL('../src/update/trusted-keys.ts', import.meta.url), 'utf8');
    assert.deepEqual(parseTrustedKeysSource(source), TRUSTED_KEYS);
    assert.deepEqual(builtInKeys().map((k) => k.keyId), slotEntries(TRUSTED_KEYS).map((k) => k.keyId));
    assert.equal(isTestBuild(), false, 'the sources carry no test key');

    const withKeys = source.replace(/^( *)current: .*$/m, `$1current: { keyId: 'il-2027-1', publicKey: '${current.publicKey}' },`)
        .replace(/^( *)next: .*$/m, `$1next: { keyId: 'il-2027-2', publicKey: '${next.publicKey}' },`);
    assert.deepEqual(parseTrustedKeysSource(withKeys), {
        current: { keyId: 'il-2027-1', publicKey: current.publicKey }, next: { keyId: 'il-2027-2', publicKey: next.publicKey },
    });
    assert.throws(() => parseTrustedKeysSource(withKeys.replace(/^( *next: .*)$/m, '$1 // later')), /not on one line/);
    assert.throws(() => parseTrustedKeysSource(`${source}\n    current: null,\n`), /2 lines for the slot current/);

    assert.throws(() => makeKeys([{ keyId: 'test-x', slot: 'current', publicKey: current.publicKey }]), /does not match/);
    assert.throws(() => makeKeys([{ keyId: 'il-2027-1', slot: 'test', publicKey: current.publicKey }]), /does not match/);
    assert.throws(() => makeKeys([
        { keyId: 'il-2027-1', slot: 'current', publicKey: current.publicKey },
        { keyId: 'il-2027-2', slot: 'next', publicKey: current.publicKey },
    ]), /twice/);
    assert.throws(() => makeKeys([{ keyId: 'il-2027-1', slot: 'current', publicKey: 'AAAA' }]), /base64 of 32 bytes/);
    assert.deepEqual(parseTestKeys(` test-a:${current.publicKey}  test-b:${next.publicKey}\n`).map((k) => k.keyId), ['test-a', 'test-b']);
    assert.throws(() => parseTestKeys(`il-2027-1:${current.publicKey}`), /not a test key/);
    assert.throws(() => parseTestKeys(`test-a:${current.publicKey}:x`), /not a test key/);
    assert.equal(parseTestKeys('').length, 0);
});

test('the build scripts and the updater share one copy of the version rules', async () => {
    const url = pathToFileURL(new URL('../../.forgejo/scripts/release-manifest.mjs', import.meta.url).pathname).href;
    const mjs = await import(url) as Record<string, unknown>;
    for (const name of ['PRODUCT', 'PLATFORM', 'VERSION_PATTERN', 'isVersion', 'compareVersions', 'assetName', 'manifestText']) {
        assert.equal(mjs[name], (rules as Record<string, unknown>)[name], name);
    }
    // What CI writes as the template parses back to the same bytes.
    const { manifest } = writePackage(dir);
    assert.equal(rules.serializeManifest(parseManifest(manifest)), manifest);
});
