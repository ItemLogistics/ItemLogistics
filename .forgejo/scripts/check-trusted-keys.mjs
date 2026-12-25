// The release check for the signing keys (docs/update-signing.md). release.yml runs it twice:
//
//   node .forgejo/scripts/check-trusted-keys.mjs                 before the build: the committed slots hold a real key
//   node .forgejo/scripts/check-trusted-keys.mjs <file>...       after it: the packed updater (update.mjs) and the
//                                                                packed server (server.mjs) trust exactly those keys
//
// A release that trusts no key could never take a signed update, and one that trusts a test key (a build with
// TEST_UPDATE_KEYS) or any key besides the committed ones would take updates nobody released. Both are refused with a
// message that says what to do. Normal CI does not run this: its builds may carry test keys and no real key.
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fingerprintOf, makeKeys, slotEntries } from '../../server/src/update/keys.ts';
import { TRUSTED_KEYS } from '../../server/src/update/trusted-keys.ts';

const GUIDE = 'see docs/update-signing.md, "Create the signing key"';

/** The committed keys as { keyId, slot, fingerprint }; refuses empty slots and malformed entries. */
export function committedKeys(slots = TRUSTED_KEYS) {
    const entries = slotEntries(slots);
    if (entries.length === 0) {
        throw new Error('server/src/update/trusted-keys.ts has no signing key. A release built now could never verify '
            + `a signed update, so it is refused. Create the key and put its public part in the current slot (${GUIDE}).`);
    }
    if (!slots.current) throw new Error('server/src/update/trusted-keys.ts has a next key but no current key');
    makeKeys(entries);
    return entries.map(({ keyId, slot, publicKey }) => ({ keyId, slot, fingerprint: fingerprintOf(publicKey) }));
}

/** Compares the keys a packed file lists (`<file> keys`, one JSON line each) with the committed ones. */
export function compareKeys(listed, committed, file = 'update.mjs') {
    const tests = listed.filter((k) => k.slot === 'test' || String(k.keyId).startsWith('test-'));
    if (tests.length > 0) {
        throw new Error(`the packed ${file} trusts the test key ${tests.map((k) => k.keyId).join(', ')}: this is a test `
            + 'build (TEST_UPDATE_KEYS) and must never be released');
    }
    const show = (keys) => keys.map((k) => `${k.slot} ${k.keyId} ${k.fingerprint}`).sort().join('; ') || 'none';
    if (show(listed) !== show(committed)) {
        throw new Error(`the packed ${file} trusts [${show(listed)}], but server/src/update/trusted-keys.ts has `
            + `[${show(committed)}]`);
    }
}

/** Runs `<node> <file> keys` with an empty environment, as the wrapper of the updater does, and parses its lines. */
export function listKeys(file, node = process.execPath) {
    const result = spawnSync(node, [file, 'keys'], { encoding: 'utf8', env: {} });
    if (result.status !== 0) throw new Error(`${file} keys failed: ${result.stderr.trim()}`);
    return result.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        const committed = committedKeys();
        for (const file of process.argv.slice(2)) compareKeys(listKeys(file), committed, basename(file));
        console.log(`trusted signing keys: ${committed.map((k) => `${k.slot} ${k.keyId} (${k.fingerprint})`).join(', ')}`);
    } catch (error) {
        console.error(`::error::check-trusted-keys: ${error.message}`);
        process.exit(1);
    }
}
