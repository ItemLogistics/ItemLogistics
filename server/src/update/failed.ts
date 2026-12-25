// The versions whose apply ended rolled back or failed (docs/offline-updates.md, section 4.4, step 8): a later apply
// of such a version is refused until `apply --reinstall`, and status lists them. Kept in
// /var/lib/itemlogistics-update/state/failed-versions.json (root 0600), the newest MAX_FAILED, written atomically:
//
//   { "format": 1, "failed": [ { "version": "<version>", "result": "rolled-back", "at": "<ISO time>" } ] }
import { readSmall, writeAtomic } from './files.ts';
import type { Layout } from './paths.ts';
import { isOtherVersion, isVersion } from './rules.ts';
import { UpdateRefused } from './verify.ts';
import { unblock } from './web-state.ts';

export const MAX_FAILED = 20;

export interface FailedVersion {
    readonly version: string;
    readonly result: 'rolled-back' | 'failed';
    readonly at: string;
}

const valid = (f: FailedVersion): boolean =>
    typeof f === 'object' && f !== null && Object.keys(f).length === 3 && (isVersion(f.version) || isOtherVersion(f.version))
    && (f.result === 'rolled-back' || f.result === 'failed') && typeof f.at === 'string' && !Number.isNaN(Date.parse(f.at));

/** The failed versions, oldest first; a file that is not valid is refused with what to do. */
export async function readFailed(l: Layout): Promise<FailedVersion[]> {
    const bad = (): never => {
        throw new UpdateRefused(0, `${l.failedFile} is not valid; check it, or remove it to forget the failed versions`);
    };
    let text: string | null;
    try {
        text = await readSmall(l.failedFile, 16 * 1024);
    } catch {
        return bad();
    }
    if (text === null) return [];
    let o: { format?: unknown; failed?: unknown };
    try {
        o = JSON.parse(text) as typeof o;
    } catch {
        return bad();
    }
    if (o?.format !== 1 || !Array.isArray(o.failed) || !o.failed.every(valid)) bad();
    // An entry of another version suffix (D8) cannot be applied here: skipped, and dropped at the next write.
    return (o.failed as FailedVersion[]).filter((f) => isVersion(f.version));
}

async function write(l: Layout, failed: readonly FailedVersion[]): Promise<void> {
    await writeAtomic(l.failedFile, `${JSON.stringify({ format: 1, failed: failed.slice(-MAX_FAILED) }, null, 2)}\n`, 0o600);
}

/** The entry of a version, or null. */
export async function failedEntry(l: Layout, version: string): Promise<FailedVersion | null> {
    return (await readFailed(l)).find((f) => f.version === version) ?? null;
}

export async function rememberFailed(l: Layout, version: string, result: FailedVersion['result'], at = new Date()): Promise<void> {
    const rest = (await readFailed(l)).filter((f) => f.version !== version);
    await write(l, [...rest, { version, result, at: at.toISOString() }]);
}

/** Forgets a version once it was installed healthy (after --reinstall, for example). */
export async function forgetFailed(l: Layout, version: string): Promise<void> {
    const all = await readFailed(l);
    if (all.some((f) => f.version === version)) await write(l, all.filter((f) => f.version !== version));
}

/**
 * After an apply (or the resume of one): a rolled back or failed version is remembered, an installed one forgotten,
 * here and among the versions blocked for the browser (web-state.ts).
 */
export async function noteOutcome(l: Layout, outcome: { result: string; to?: string }, warn: (line: string) => void): Promise<void> {
    if (!outcome.to) return;
    try {
        if (outcome.result === 'rolled-back' || outcome.result === 'failed') await rememberFailed(l, outcome.to, outcome.result);
        else if (outcome.result === 'updated') await forgetFailed(l, outcome.to);
    } catch (error) {
        warn(`could not note the result of ${outcome.to} in ${l.failedFile}: ${(error as Error).message}`);
    }
    if (outcome.result !== 'updated') return;
    await unblock(l, outcome.to).catch((error: Error) => warn(`could not note the result of ${outcome.to} in ${l.webStateFile}: ${error.message}`));
}
