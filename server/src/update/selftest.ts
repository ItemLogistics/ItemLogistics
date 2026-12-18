// `update.mjs selftest`: run by the updater with the NEW release's own Node and update.mjs before the updater
// symlink moves to it (docs/offline-updates.md, section 4.4, step 7). Ed25519 with the test vector of RFC 8032
// (test 1), at least one trusted key loads, the tar reader takes a good archive and refuses a ".." path, and the
// certificate encoder's vectors pass (src/tls/selftest.ts).
import { createPublicKey, verify } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { tlsSelftest } from '../tls/selftest.ts';
import { builtInKeys } from './keys.ts';
import { extractTar } from './tar.ts';
import { tarArchive } from './tar-write.ts';
import { UpdateRefused } from './verify.ts';

const RFC8032_KEY = '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=';
const RFC8032_SIG = '5VZDAMNgrHKQhuLMgG6CioSHfx645dl02HPgZSJJAVVfuIIVkKM7rMYeOXAc+bRr0lv18FlbviRlUUFDjnoQCw==';

export async function selftest(): Promise<string[]> {
    const done: string[] = [];
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(RFC8032_KEY, 'base64').toString('base64url') }, format: 'jwk' });
    if (!verify(null, Buffer.alloc(0), key, Buffer.from(RFC8032_SIG, 'base64'))) throw new Error('Ed25519 test vector fails');
    if (verify(null, Buffer.from('x'), key, Buffer.from(RFC8032_SIG, 'base64'))) throw new Error('Ed25519 accepts a wrong message');
    done.push('Ed25519 test vector');
    // An updater that trusts no key could never take another update: it must not become the updater.
    const keys = builtInKeys();
    if (keys.length === 0) throw new Error('this updater trusts no signing key');
    done.push(`${keys.length} trusted key(s) load`);

    const dir = await mkdtemp(join(tmpdir(), 'il-selftest-'));
    try {
        const good = tarArchive([{ name: 'app/', type: '5' }, { name: 'app/VERSION', data: 'x\n', mode: 0o644 }]);
        await extractTar(Readable.from([good]), dir, { maxBytes: 2, exact: true });
        if ((await readFile(join(dir, 'VERSION'), 'utf8')) !== 'x\n') throw new Error('the tar reader wrote wrong bytes');
        const bad = tarArchive([{ name: 'app/', type: '5' }, { name: 'app/../x', data: 'x' }]);
        const refused = await extractTar(Readable.from([bad]), join(dir, 'none'), { maxBytes: 10 }).then(() => false,
            (error: unknown) => error instanceof UpdateRefused);
        if (!refused) throw new Error('the tar reader took a ".." path');
        done.push('tar reader');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
    done.push(...tlsSelftest());
    return done;
}
