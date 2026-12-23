// The name lookups of what the hosting opens to the internet by itself (#65 step 12): the tunnels, and the certificate
// authority of Let's Encrypt. All of them share one gate, which lets one lookup through at a time.
//
// Nothing can cancel a name lookup, and one that no name server answers holds a thread of Node until it ends by itself, half a
// minute or more. Node starts at most half of its threads for lookups (UV_THREADPOOL_SIZE=8: 4). The online lookups of the app
// (get.ts) and the notifications (notify/sender.ts) may each have 3 open, this gate has 1: of these 7 at most 4 run at once, and
// 4 threads are left for password hashes and files. So a tunnel that cannot find its server never keeps the others waiting
// for long. A lookup its caller gave up keeps the gate closed until it has really ended.
import { lookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';

export type Ask = (host: string, done: (error: Error | null, addresses: readonly LookupAddress[]) => void) => void;

export interface Names {
    /** The addresses of a host (an address is its own); rejects with the signal's reason when that comes first. */
    resolve(host: string, signal: AbortSignal): Promise<readonly LookupAddress[]>;
}

const system: Ask = (host, done) => lookup(host, { all: true }, (error, addresses) => done(error, addresses));

export function createNames(ask: Ask = system): Names {
    let last: Promise<unknown> = Promise.resolve();
    return {
        resolve(host, signal) {
            const bare = host.replace(/^\[(.*)\]$/, '$1');
            const family = isIP(bare);
            if (family !== 0) return Promise.resolve([{ address: bare, family }]);
            const looked = last.then(() => {
                signal.throwIfAborted();
                return new Promise<readonly LookupAddress[]>((resolve, reject) => ask(bare, (error, found) => (error ? reject(error) : resolve(found))));
            });
            last = looked.catch(() => {});
            return new Promise((resolve, reject) => {
                const abort = (): void => reject(signal.reason);
                if (signal.aborted) return abort();
                signal.addEventListener('abort', abort, { once: true });
                looked.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
            });
        },
    };
}

/** The gate of this process. */
export const names = createNames();

/** The lookup option of a connection whose host has been looked up already. */
export const known = (addresses: readonly LookupAddress[]): LookupFunction => (_host, options, done) => {
    if (options.all === true) return done(null, [...addresses]);
    const first = addresses[0]!;
    done(null, first.address, first.family);
};
