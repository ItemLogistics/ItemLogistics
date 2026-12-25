// One change at a time (docs/offline-updates.md, section 4): apply, rollback and prune take the lock file
// state/apply.lock, created with O_EXCL and holding the process id. A lock whose process is gone (or is no updater any
// more) is stale: it is renamed aside and removed only if it still is the lock judged stale, so two updaters started
// after a crash cannot both take it. They also refuse while install.sh runs, which changes the same folders;
// install.sh in turn refuses while the lock is held by a running updater. An install.sh that is an ancestor of this
// process does not count: it called the certificate tool itself at its end, after its own changes (its HTTPS setup).
// Both run as root, so only processes that root started and that run as root count, whatever the arguments of others say.
import { access, link, readdir, readFile, readlink, rename, stat, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { uidsIn } from './app-processes.ts';
import { createNew, errno, readSmall, syncDir } from './files.ts';
import type { Layout } from './paths.ts';
import { UpdateRefused } from './verify.ts';
import { runningAnswer } from './web-files.ts';

/**
 * The arguments of a process of root, from <proc>/<pid>/cmdline; null when it is gone or belongs to another user. The
 * owner of the folder is the user the process runs as; the files in it may belong to root although the process does not.
 * The first number of the line Uid in status is the user who started it. When that line cannot be read, the owner alone
 * decides: better a refusal than two writers.
 */
async function rootCommandLine(l: Layout, pid: number): Promise<string[] | null> {
    const folder = join(l.proc, String(pid));
    try {
        if ((await stat(folder)).uid !== l.rootUid) return null;
        const [started] = uidsIn(await readFile(join(folder, 'status'), 'utf8').catch(() => ''));
        if (started !== undefined && started !== l.rootUid) return null;
        const text = await readFile(join(folder, 'cmdline'), 'utf8');
        return text.split('\0').filter(Boolean);
    } catch {
        return null;
    }
}

const isUpdater = (args: readonly string[] | null): boolean => !!args?.some((a) => /(^|\/)update\.mjs$/.test(a));

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/**
 * Whether a process runs ItemLogistics' install.sh: an argument .../system/install.sh, or any install.sh (also one
 * started in its folder, `sh install.sh`) next to itemlogistics.service and itemlogistics-update. A relative name
 * whose process folder cannot be read counts as install.sh: better a refusal than two writers.
 */
async function isInstaller(proc: string, pid: number, args: readonly string[]): Promise<boolean> {
    for (const arg of args) {
        if (!/(^|\/)install\.sh$/.test(arg)) continue;
        if (/(^|\/)system\/install\.sh$/.test(arg)) return true;
        let path = arg;
        if (!isAbsolute(arg)) {
            const cwd = await readlink(join(proc, String(pid), 'cwd')).catch(() => null);
            if (cwd === null) return true;
            path = join(cwd, arg);
        }
        const dir = dirname(path);
        if (await exists(join(dir, 'itemlogistics.service')) && await exists(join(dir, 'itemlogistics-update'))) return true;
    }
    return false;
}

/** The parent process of pid, from <proc>/<pid>/stat (the field after the name in parentheses); null when unknown. */
async function parentOf(proc: string, pid: number): Promise<number | null> {
    const text = await readFile(join(proc, String(pid), 'stat'), 'utf8').catch(() => null);
    const ppid = Number(text?.slice(text.lastIndexOf(')') + 2).split(' ')[1]);
    return Number.isSafeInteger(ppid) && ppid > 0 ? ppid : null;
}

/** This process's parent, its parent and so on (at most 64), as far as <proc> tells. */
async function ancestors(proc: string): Promise<Set<number>> {
    const found = new Set<number>();
    for (let pid: number | null = process.ppid; pid !== null && pid > 1 && !found.has(pid) && found.size < 64; pid = await parentOf(proc, pid)) {
        found.add(pid);
    }
    return found;
}

/** The process id of an install.sh that root runs and that did not start this process, or null. */
export async function runningInstaller(l: Layout): Promise<number | null> {
    let names: string[];
    try {
        names = await readdir(l.proc);
    } catch {
        return null;
    }
    const callers = await ancestors(l.proc);
    for (const name of names) {
        if (!/^\d+$/.test(name) || Number(name) === process.pid || callers.has(Number(name))) continue;
        const args = await rootCommandLine(l, Number(name));
        if (args && await isInstaller(l.proc, Number(name), args)) return Number(name);
    }
    return null;
}

/** The process id and command of the updater that holds the lock and runs; null when none does (or the lock is stale). */
export async function liveHolder(l: Layout): Promise<{ pid: number; command: string } | null> {
    const held = await readSmall(l.lockFile).catch(() => null);
    const [pid = 0, command = ''] = (held ?? '').trim().split(' ').map((w, i) => (i === 0 ? Number(w) : w)) as [number, string];
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return null;
    return isUpdater(await rootCommandLine(l, pid)) ? { pid, command } : null;
}

/** Whether neither an updater that holds the lock nor install.sh runs; a walk through all processes. */
export const nobodyChanges = async (l: Layout): Promise<boolean> => await liveHolder(l) === null && await runningInstaller(l) === null;

/** The lock is held by an updater that runs; holder is its command (apply, rollback, resume, prune). */
export class LockBusy extends UpdateRefused {
    readonly holder: string;
    constructor(message: string, holder: string) {
        super(0, message, { code: 'busy' });
        this.holder = holder;
    }
}

export interface Lock {
    release(): Promise<void>;
}

/**
 * Removes the lock file if it still holds `held` (judged stale): renamed aside first, so a lock another updater took in
 * the meantime is never removed but put back. True when the stale lock is gone (or was gone already).
 */
export async function breakStaleLock(l: Layout, held: string): Promise<boolean> {
    const aside = `${l.lockFile}.stale-${process.pid}`;
    await unlink(aside).catch(() => {});
    try {
        await rename(l.lockFile, aside);
    } catch (error) {
        if (errno(error) === 'ENOENT') return true;
        throw error;
    }
    const moved = (await readSmall(aside)) ?? '';
    if (moved !== held) {
        // A fresh lock of another updater: back under its name (unless a third one took the name since).
        await link(aside, l.lockFile).catch(() => {});
        await unlink(aside);
        return false;
    }
    await unlink(aside);
    await syncDir(l.state);
    return true;
}

/** Takes the lock for command; refuses while another updater holds it or install.sh runs. note() tells of a stale lock. */
export async function takeLock(l: Layout, command: string, note: (line: string) => void): Promise<Lock> {
    const installer = await runningInstaller(l);
    if (installer !== null) throw new UpdateRefused(0, `install.sh runs (process ${installer}); wait until it is done`, { code: 'busy' });
    const content = `${process.pid} ${command}\n`;
    const busy = (pid: number, held: string): never => {
        const holder = held.trim().split(' ').slice(1).join(' ');
        throw new LockBusy(`another itemlogistics-update runs (process ${pid}, ${holder}); `
            + 'wait until it is done, then see: itemlogistics-update status', holder);
    };
    // Written whole under a name of its own, then linked to the lock's name (atomic, fails when it exists): another
    // updater never sees a lock without its process id.
    const own = `${l.lockFile}.new-${process.pid}`;
    for (let attempt = 0; ; attempt++) {
        try {
            await unlink(own).catch(() => {});
            const handle = await createNew(own, 0o600);
            try {
                await handle.writeFile(content);
                await handle.sync();
            } finally {
                await handle.close();
            }
            try {
                await link(own, l.lockFile);
            } finally {
                await unlink(own);
            }
            await syncDir(l.state);
            break;
        } catch (error) {
            if (errno(error) === 'ENOENT') {
                throw new UpdateRefused(0, `${l.state} is missing: is ItemLogistics installed (app/system/install.sh)?`);
            }
            if (errno(error) !== 'EEXIST' || attempt > 2) throw error;
        }
        const held = (await readSmall(l.lockFile)) ?? '';
        const pid = Number(held.split(' ')[0]);
        // A lock with this process's own id is left from before a reboot: the id was given out again.
        if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid && isUpdater(await rootCommandLine(l, pid))) busy(pid, held);
        if (await breakStaleLock(l, held)) {
            note(`removed a stale lock (${JSON.stringify(held.trim())}): no other updater of root runs under its process id`);
        } else {
            const now = (await readSmall(l.lockFile)) ?? '';
            busy(Number(now.split(' ')[0]) || 0, now);
        }
    }
    return {
        async release() {
            if ((await readSmall(l.lockFile)) === content) await unlink(l.lockFile);
        },
    };
}

/** How long a run from the browser is waited for (docs/updating.md, "From the browser"). */
export const WEB_WAIT_MS = 10 * 60_000;
/** Between its answer and the end of its process: the lock goes last. */
const WEB_ENDS_MS = 10_000;

/**
 * takeLock that first waits for a run from the browser to end: nobody at the terminal started it, and after it the pause
 * (web-state.ts) keeps the next one away. Such a run holds the lock while the answer for the browser says running. Every
 * other holder is refused at once.
 */
export async function takeLockAfterWeb(l: Layout, command: string, note: (line: string) => void, waitMs = WEB_WAIT_MS): Promise<Lock> {
    const end = performance.now() + waitMs;
    let seen: number | null = null;
    for (;;) {
        try {
            return await takeLock(l, command, note);
        } catch (error) {
            if (!(error instanceof LockBusy)) throw error;
            const now = performance.now();
            const runs = await runningAnswer(l.webFile).then((answer) => answer !== null, () => false);
            if (runs && seen === null) note(`a request from the browser is carried out; waiting for its end (at most ${Math.round(waitMs / 60_000)} minutes)`);
            if (runs) seen = now;
            if (seen === null || now >= end || now - seen > WEB_ENDS_MS) throw error;
            await new Promise((resolve) => setTimeout(resolve, Math.min(500, waitMs)));
        }
    }
}
