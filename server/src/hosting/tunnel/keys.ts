// The SSH key of the tunnels of Serveo (#65 step 12, PR 12f; TunnelService.cs before): made once with ssh-keygen, kept in the
// settings. The public one is shown on the Settings page, to be added to the Serveo account; the private one leaves the
// database only as the file ssh reads while it signs in (serveo.ts).
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBlank } from '../../lib/dotnet-case.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { setting, setValue } from '../../lib/settings.ts';
import type { Log } from '../../signin/store.ts';
import { findProgram, smallEnvironment } from './program.ts';

export const PRIVATE_KEY = 'serveo.ssh.private';
export const PUBLIC_KEY = 'serveo.ssh.public';
const LIMIT_MS = 120_000;

interface Pair { readonly privateKey: string; readonly publicKey: string }

/** Rejects with the exit code or the reason; its messages name no key. */
async function makePair(env: Readonly<Record<string, string | undefined>>): Promise<Pair> {
    const program = findProgram('ssh-keygen', env);
    if (program === null) throw new Error('ssh-keygen not found. Install the OpenSSH client (e.g. sudo apt install openssh-client).');
    // For this user only
    const folder = mkdtempSync(join(tmpdir(), 'serveo-key-'));
    try {
        const file = join(folder, 'key');
        await new Promise<void>((resolve, reject) => {
            execFile(program, ['-t', 'rsa', '-b', '4096', '-f', file, '-N', '', '-q', '-C', 'InventoryStore'],
                { env: smallEnvironment(env), timeout: LIMIT_MS, killSignal: 'SIGKILL' },
                (error) => (error === null ? resolve() : reject(new Error(`ssh-keygen failed (${String(error.code ?? error.signal)})`))));
        });
        return { privateKey: readFileSync(file, 'utf8'), publicKey: readFileSync(`${file}.pub`, 'utf8').trim() };
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

export interface Keys {
    /** The public key, made when there is none yet; renew: made anew. The old pair stays until the new one is there. */
    publicKey(renew: boolean): Promise<string>;
}

export function serveoKeys(db: DbAccess, env: Readonly<Record<string, string | undefined>>, log: Log): Keys {
    const stored = (): string | null => {
        const key = db.read((d) => setting(d, PUBLIC_KEY));
        return key === undefined || key === null || isBlank(key) ? null : key;
    };
    // One at a time, so that two clicks do not end with one key on the page and another one in the database
    let last: Promise<unknown> = Promise.resolve();
    const next = async (renew: boolean): Promise<string> => {
        const there = renew ? null : stored();
        if (there !== null) return there;
        const { privateKey, publicKey } = await makePair(env);
        await db.write((d) => {
            setValue(d, PRIVATE_KEY, privateKey);
            setValue(d, PUBLIC_KEY, publicKey);
        });
        log('info', 'the SSH key for Serveo is made and stored', { event: 'tunnel-key' });
        return publicKey;
    };
    return {
        publicKey(renew) {
            const made = last.then(() => next(renew));
            last = made.catch(() => {});
            return made;
        },
    };
}
