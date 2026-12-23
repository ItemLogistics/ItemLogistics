// A tunnel of Cloudflare (#65 step 12, PR 12f; TunnelService.cs before): the program cloudflared in <data>/tools, fetched when
// it is missing. A quick tunnel gets an address by chance, which the program prints. A named one has a token, handed over in
// the environment (TUNNEL_TOKEN), and an address that is set up at Cloudflare: it is not printed, so the settings have it.
import { randomUUID } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { TunnelError } from './errors.ts';
import { get } from './get.ts';
import { runProgram, smallEnvironment } from './program.ts';
import type { Attempt, Started } from './start.ts';

const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** Fetches the program under a second name first, so that nobody ever starts half of it. */
async function download(file: string, { services, names, outbound, times, signal }: Attempt): Promise<void> {
    mkdirSync(dirname(file), { recursive: true });
    const part = `${file}.${randomUUID()}`;
    const silent = new AbortController();
    const timer = setTimeout(() => silent.abort(new Error(`no answer from ${new URL(services.cloudflared).host}`)), times.silence);
    const either = AbortSignal.any([signal, silent.signal]);
    try {
        const answer = await get(services.cloudflared, { names, outbound, signal: either });
        // Opened here and not by the stream, which could create the file only after a failure had already removed it
        const fd = openSync(part, 'wx');
        let size = 0;
        await pipeline(answer, async function* (chunks: AsyncIterable<Buffer>) {
            for await (const chunk of chunks) {
                timer.refresh();
                if ((size += chunk.length) > times.size) throw new Error('the program is too big');
                yield chunk;
            }
        }, createWriteStream(part, { fd, flush: true }), { signal: either });
        chmodSync(part, 0o755);
        renameSync(part, file);
    } catch (error) {
        throw either.aborted ? either.reason : error;
    } finally {
        clearTimeout(timer);
        rmSync(part, { force: true });
    }
}

/** token null: a quick tunnel. address: the public one of a named tunnel, when it is known. */
export async function startCloudflared(token: string | null, address: string | null, attempt: Attempt): Promise<Started> {
    const { dataDir, port, env, times, signal } = attempt;
    const file = join(dataDir, 'tools', 'cloudflared');
    if (!existsSync(file)) {
        attempt.downloading(true);
        attempt.log('info', 'cloudflared is fetched', { event: 'tunnel-download' });
        await download(file, attempt);
        signal.throwIfAborted();
        attempt.downloading(false);
    }
    const early = new TunnelError((t) => t('Tunnel process exited early — check your token.'));
    // Nothing that can stand in the environment; Node would name it in its error
    if (token?.includes('\0')) throw early;

    const printed = Promise.withResolvers<string | null>();
    const ended = runProgram(file, token === null ? ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`] : ['tunnel', '--no-autoupdate', 'run'], {
        env: { ...smallEnvironment(env), ...(token === null ? {} : { TUNNEL_TOKEN: trimNet(token) }) }, signal,
        onLine: (line, from) => {
            const found = from === 'err' ? line.match(ADDRESS) : null;
            if (found !== null) printed.resolve(found[0]);
        },
    });
    if (token !== null && address !== null && !isBlank(address)) {
        const over = await Promise.race([ended.then(() => true), sleep(times.named, false, { signal })]);
        if (over) throw early;
        return { url: address.startsWith('https://') ? address : `https://${address}`, ended };
    }
    const url = await Promise.race([printed.promise, ended.then(() => null), sleep(times.address, null, { signal })]);
    if (url === null) throw new TunnelError((t) => t('Tunnel did not return a URL within 30 seconds.'));
    return { url, ended };
}
