// A tunnel of serveo.net (#65 step 12, PR 12f; TunnelService.cs before): the ssh client of the system forwards port 80 of the
// wanted name at Serveo to this server, signed in with the key of keys.ts. What ssh says decides whether the tunnel is there,
// or why not.
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isBlank } from '../../lib/dotnet-case.ts';
import { setting } from '../../lib/settings.ts';
import type { Translate } from '../../modules/texts/catalog.ts';
import { TunnelError } from './errors.ts';
import { PRIVATE_KEY } from './keys.ts';
import { findProgram, runProgram, smallEnvironment } from './program.ts';
import type { Attempt, Started } from './start.ts';

/** The output is shown when nothing in it is known: this much of it, more than ssh -v says until it is signed in */
const MAX_OUTPUT = 32 * 1024;

type Reason = (t: Translate) => string;

/** What a line of ssh means: true, the tunnel is there; a reason why it is not; null, nothing yet. */
export function meaning(line: string, subdomain: string): true | Reason | null {
    const says = (...texts: string[]): boolean => texts.some((text) => line.includes(text));
    const text = line.trim();
    if (says('Forwarding HTTP', '.serveousercontent.com', 'remote forward success', 'all expected forwarding replies received')) return true;
    if (says('Permission denied'))
        return (t) => t('SSH auth failed (Permission denied). Make sure your public key is added to your Serveo account at console.serveo.net.');
    if (says('already in use')) return (t) => t("Subdomain '{0}' is already in use. Choose a different name.", subdomain);
    if (says('Could not request', 'remote port forwarding failed')) return (t) => t('Port forwarding rejected: {0}', text);
    if (says('Connection refused', 'Connection timed out', 'No route to host'))
        return (t) => t('Cannot reach serveo.net: {0}. Check port 22 is not blocked.', text);
    return null;
}

const failed = (reason: Reason): TunnelError => new TunnelError((t) => `${t('Serveo tunnel failed.')}\n${reason(t)}`);

export async function startServeo(subdomain: string, { db, port, env, times, signal }: Attempt): Promise<Started> {
    const key = db.read((d) => setting(d, PRIVATE_KEY)) ?? '';
    if (isBlank(key)) throw new TunnelError((t) => t('SSH key not found. Complete the Serveo setup in Settings first.'));
    const ssh = findProgram('ssh', env);
    if (ssh === null) throw new TunnelError((t) => t('ssh not found: ssh not found. Install the OpenSSH client (e.g. sudo apt install openssh-client).'));

    const file = join(tmpdir(), `serveo_${randomUUID()}.key`);
    try {
        writeFileSync(file, key, { mode: 0o600, flag: 'wx' });
        const known = Promise.withResolvers<true | Reason>();
        let output = '';
        const ended = runProgram(ssh, [
            '-i', file, '-F', 'none', '-R', `${subdomain}:80:localhost:${port}`, 'serveo.net', '-N', '-v',
            '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
            '-o', 'ExitOnForwardFailure=yes', '-o', 'PasswordAuthentication=no',
        ], {
            env: smallEnvironment(env), signal,
            onLine: (line, from) => {
                if (output.length < MAX_OUTPUT) output += `[${from}] ${line}\n`;
                const means = meaning(line, subdomain);
                if (means !== null) known.resolve(means);
            },
        });
        const said = await Promise.race([
            known.promise, ended.then((code) => code ?? 0), sleep(times.ssh, null, { signal }),
        ]);
        if (said === true) return { url: `https://${subdomain}.serveousercontent.com`, ended };
        if (typeof said === 'function') throw failed(said);
        // Nothing that is known: all it said
        if (!isBlank(output)) throw failed(() => output);
        throw failed((t) => (said === null ? t('No output received within 45s.') : t('Process exited (code {0}) with no output.', said)));
    } finally {
        // ssh has read it once it is signed in
        rmSync(file, { force: true });
    }
}
