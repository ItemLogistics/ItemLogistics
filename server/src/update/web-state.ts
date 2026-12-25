// What the updater remembers between two requests from the browser, in state/web-state.json (root 0600):
//
//   { "format": 1, "until": "<ISO time>" | null, "failures": 0, "blocked": ["<version>"] }
//
// until: a run that took the lock keeps apply, rollback and the nightly renewal out, so the next request is refused for
// a minute after it, and twice as long after each run in a row that did not succeed, an hour at most. blocked: the
// versions for which the app was stopped once without the update succeeding, whatever the reason; from the browser they
// are refused until they were installed at the terminal, so that one package cannot stop the app again and again. This
// is a file of its own because an older updater refuses a state.json or failed-versions.json with anything new in it.
import { readSmall, writeAtomic } from './files.ts';
import type { Layout } from './paths.ts';
import { isOtherVersion, isVersion } from './rules.ts';
import { UpdateRefused } from './verify.ts';

export const MAX_BLOCKED = 20;
const MINUTE = 60_000;
export const MAX_PAUSE_MS = 60 * MINUTE;

export interface WebState {
    readonly until: string | null;
    /** Runs in a row that did not succeed. */
    readonly failures: number;
    /** Oldest first. */
    readonly blocked: readonly string[];
}

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

/** The state; without a file nothing is known. One that is not valid refuses every request until root resets it. */
export async function readWebState(l: Layout): Promise<WebState> {
    let o: Record<string, unknown> | null = null;
    try {
        const text = await readSmall(l.webStateFile, 16 * 1024);
        if (text === null) return { until: null, failures: 0, blocked: [] };
        o = JSON.parse(text) as Record<string, unknown> | null;
    } catch {
        o = null;
    }
    const { until, failures, blocked } = o ?? {};
    if (o?.format !== 1 || Object.keys(o).length !== 4 || (until !== null && !isTime(until)) || !Number.isSafeInteger(failures)
        || (failures as number) < 0 || !Array.isArray(blocked) || !blocked.every((v) => isVersion(v) || isOtherVersion(v))) {
        throw new UpdateRefused(0, `${l.webStateFile} is not valid; requests from the browser are refused until this is run: `
            + 'sudo itemlogistics-update web on (it forgets the pause and the blocked versions)', { code: 'other' });
    }
    return { until, failures: failures as number, blocked: blocked as string[] };
}

const write = (l: Layout, { until, failures, blocked }: WebState): Promise<void> =>
    writeAtomic(l.webStateFile, `${JSON.stringify({ format: 1, until, failures, blocked: blocked.slice(-MAX_BLOCKED) })}\n`, 0o600);

/** The end of the pause that counts now, or null. One that is further away than the longest pause: the clock was set back. */
export function pausedUntil({ until }: WebState, now: Date): string | null {
    const left = until === null ? 0 : Date.parse(until) - now.getTime();
    return left > 0 && left <= MAX_PAUSE_MS ? until : null;
}

/** How long the pause after a run is: 1 minute, then 1, 2, 4 ... 60 after so many failures in a row. */
export const pauseMs = (failures: number): number => Math.min(MAX_PAUSE_MS, MINUTE * 2 ** Math.min(10, Math.max(0, failures - 1)));

export interface RunEnd {
    readonly to: string | null;
    readonly updated: boolean;
    /** The app was stopped for it. */
    readonly stopped: boolean;
}

/** Records a run that took the lock: its pause, and its version as blocked or free. The end of the pause. */
export async function recordRun(l: Layout, { to, updated, stopped }: RunEnd, now: Date): Promise<string> {
    const old = await readWebState(l);
    const failures = updated ? 0 : Math.min(old.failures + 1, 100);
    const until = new Date(now.getTime() + pauseMs(failures)).toISOString();
    const rest = old.blocked.filter((v) => v !== to);
    const blocked = to === null || (!stopped && !updated) ? old.blocked : updated ? rest : [...rest, to];
    await write(l, { until, failures, blocked });
    return until;
}

/** A version that was installed after all (also at the terminal) is free again. */
export async function unblock(l: Layout, version: string): Promise<void> {
    const state = await readWebState(l);
    if (state.blocked.includes(version)) await write(l, { ...state, blocked: state.blocked.filter((v) => v !== version) });
}
