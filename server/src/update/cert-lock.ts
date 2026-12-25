// The certificate commands under the update lock (lock.ts), and what they leave for the app: the certificates in
// status.json, noted again after each of them, and the list of approved names of a server from before (cert-names.ts).
import type { CertContext } from './cert-args.ts';
import { fillNames } from './cert-names.ts';
import { certReport } from './cert-served.ts';
import { refuseWhileUpdating } from './cert-store.ts';
import { takeLock } from './lock.ts';
import type { Layout } from './paths.ts';
import { noteCertificates } from './status.ts';

/**
 * Puts what the app may know of the certificates into status.json. Only while the update lock is held: an apply's
 * writeStatus between its read and its write would be lost otherwise.
 */
export async function noteLocked(l: Layout, context: CertContext): Promise<void> {
    const now = context.now ?? new Date();
    await certReport(l, now, context.host).then((report) => noteCertificates(l, report, now)).catch(() => {});
}

/** The same for init, which works without the lock: only when nobody holds it. The next command notes them otherwise. */
export async function noteWhenFree(l: Layout, context: CertContext): Promise<void> {
    const lock = await takeLock(l, 'cert init', (line) => context.io.err(line)).catch(() => null);
    if (lock === null) return;
    try {
        await noteLocked(l, context);
    } finally {
        await lock.release();
    }
}

/** Makes the list of approved names where there is none yet. A command that needs the names reads them itself and refuses then. */
export const fillLocked = (l: Layout, context: CertContext): Promise<void> =>
    fillNames(l, context.now ?? new Date()).catch((error: unknown) =>
        context.io.err(`the list of approved names was not made: ${(error as Error).message}`));

/** body under the update lock, refused while an update run is open; status.json notes the certificates after it. */
export async function locked<T>(l: Layout, command: string, context: CertContext, body: () => Promise<T>): Promise<T> {
    const lock = await takeLock(l, `cert ${command}`, (line) => context.io.err(line));
    try {
        await refuseWhileUpdating(l);
        try {
            await fillLocked(l, context);
            return await body();
        } finally {
            await noteLocked(l, context);
        }
    } finally {
        await lock.release();
    }
}
