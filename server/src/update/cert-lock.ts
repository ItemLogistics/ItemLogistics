// The certificate commands under the update lock (lock.ts), and what they leave for the app: the certificates in
// status.json, noted again after each of them, and the list of approved names of a server from before (cert-names.ts).
import { isDeepStrictEqual } from 'node:util';
import type { CertContext } from './cert-args.ts';
import { fillNames } from './cert-names.ts';
import { certReport } from './cert-served.ts';
import { refuseWhileUpdating } from './cert-store.ts';
import { takeLock } from './lock.ts';
import type { Layout } from './paths.ts';
import { noteCertificates, readStatus } from './status.ts';

/**
 * Puts what the app may know of the certificates into status.json. Only while the update lock is held: an apply's
 * writeStatus between its read and its write would be lost otherwise. booting: the names and addresses that may be chosen stay
 * as they were noted, as the server may not have its addresses yet.
 */
export async function noteLocked(l: Layout, context: CertContext, booting = false): Promise<void> {
    const now = context.now ?? new Date();
    await certReport(l, now, context.host).then(async (report) => {
        const names = booting ? (await readStatus(l))?.certificates?.details?.names : undefined;
        await noteCertificates(l, names ? { ...report, details: { ...report.details, names } } : report, now);
    }).catch(() => {});
}

/** Whether status.json already tells the app what is true now. Only a look: it takes no lock. */
export async function isNoted(l: Layout, context: CertContext): Promise<boolean> {
    const { details } = await certReport(l, context.now ?? new Date(), context.host);
    return isDeepStrictEqual(JSON.parse(JSON.stringify(details)), (await readStatus(l))?.certificates?.details);
}

/**
 * The same for whoever works without the lock (init, the end of a request from the browser): only when nobody holds it. The
 * next command notes them otherwise. first: what else has to be done with the lock held; when it throws, nothing is noted.
 */
export async function noteWhenFree(l: Layout, context: CertContext, command = 'cert init', first?: () => Promise<void>, booting = false): Promise<void> {
    const lock = await takeLock(l, command, (line) => context.io.err(line)).catch(() => null);
    if (lock === null) return;
    try {
        await first?.();
        await noteLocked(l, context, booting);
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
