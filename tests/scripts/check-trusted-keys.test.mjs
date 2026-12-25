// Tests for .forgejo/scripts/check-trusted-keys.mjs, the release check of the signing keys (docs/update-signing.md):
// a release needs a real committed key, and its packed updater and server must trust exactly the committed keys, never
// a test key.
// The keys are throwaway keys made here; the stand-in updaters only print key lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { committedKeys, compareKeys, listKeys } from '../../.forgejo/scripts/check-trusted-keys.mjs';
import { fingerprintOf, rawPublicKey } from '../../server/src/update/keys.ts';
import { TRUSTED_KEYS } from '../../server/src/update/trusted-keys.ts';

const script = fileURLToPath(new URL('../../.forgejo/scripts/check-trusted-keys.mjs', import.meta.url));
const publicKey = () => rawPublicKey(generateKeyPairSync('ed25519').publicKey);
const a = { keyId: 'il-2027-1', publicKey: publicKey() };
const b = { keyId: 'il-2027-2', publicKey: publicKey() };

test('a release needs a real key in the current slot', () => {
    assert.throws(() => committedKeys({ current: null, next: null }), /has no signing key\. A release built now could never verify a signed update/);
    assert.throws(() => committedKeys({ current: null, next: b }), /a next key but no current key/);
    assert.throws(() => committedKeys({ current: { ...a, keyId: 'test-a' }, next: null }), /does not match/);
    assert.deepEqual(committedKeys({ current: a, next: b }), [
        { keyId: 'il-2027-1', slot: 'current', fingerprint: fingerprintOf(a.publicKey) },
        { keyId: 'il-2027-2', slot: 'next', fingerprint: fingerprintOf(b.publicKey) },
    ]);
    // Until the owner commits the real key, the release workflow fails before it builds anything, naming the guide.
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    if (TRUSTED_KEYS.current === null) {
        assert.equal(run.status, 1);
        assert.match(run.stderr, /^::error::check-trusted-keys: .*docs\/update-signing\.md/);
    } else {
        assert.equal(run.status, 0, run.stderr);
        assert.match(run.stdout, /^trusted signing keys: current il-/);
    }
});

test('a packed file must trust exactly the committed keys and no test key', () => {
    const committed = committedKeys({ current: a, next: b });
    compareKeys([...committed].reverse(), committed);
    const test = { keyId: 'test-p2', slot: 'test', fingerprint: '0'.repeat(32) };
    assert.throws(() => compareKeys([...committed, test], committed), /trusts the test key test-p2: this is a test build/);
    assert.throws(() => compareKeys([{ ...test, slot: 'current' }], committed), /test key test-p2/);
    assert.throws(() => compareKeys([committed[0]], committed), /trusts \[current il-2027-1 [0-9a-f]+\], but .* has \[/);
    assert.throws(() => compareKeys([], committed), /trusts \[none\]/);
    assert.throws(() => compareKeys([{ ...committed[0], fingerprint: 'f'.repeat(32) }, committed[1]], committed), /but/);
});

test('a test key in either packed file is refused by name; without one both pass', { skip: TRUSTED_KEYS.current === null }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-both-'));
    try {
        const real = committedKeys(), test = { keyId: 'test-x', slot: 'test', fingerprint: '0'.repeat(32) };
        const check = (updater, server) => {
            const files = Object.entries({ 'update.mjs': updater, 'server.mjs': server }).map(([name, keys]) => {
                writeFileSync(join(dir, name), keys.map((key) => `console.log(${JSON.stringify(JSON.stringify(key))});`).join('\n'));
                return join(dir, name);
            });
            return spawnSync(process.execPath, [script, ...files], { encoding: 'utf8' });
        };
        assert.equal(check(real, real).status, 0);
        for (const [name, run] of [['update.mjs', check([...real, test], real)], ['server.mjs', check(real, [...real, test])]]) {
            assert.equal(run.status, 1, name);
            assert.ok(run.stderr.includes(`the packed ${name} trusts the test key test-x`), run.stderr);
        }
        assert.match(check(real, []).stderr, /the packed server\.mjs trusts \[none\]/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the key list comes from the updater run with an empty environment', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-keys-'));
    try {
        const stub = join(dir, 'update.mjs');
        writeFileSync(stub, `if (process.argv[2] !== 'keys' || Object.keys(process.env).length) process.exit(3);
            console.log(JSON.stringify({ keyId: 'test-x', slot: 'test', fingerprint: 'ab' }));`);
        assert.deepEqual(listKeys(stub), [{ keyId: 'test-x', slot: 'test', fingerprint: 'ab' }]);
        writeFileSync(stub, 'process.exit(1)');
        assert.throws(() => listKeys(stub), /keys failed/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
