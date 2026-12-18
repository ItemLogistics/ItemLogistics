// One change at a time (docs/offline-updates.md, section 4): apply, rollback and prune take the lock file
// state/apply.lock, created with O_EXCL and holding the process id. A lock whose process is gone (or is no updater any
// more) is stale: it is renamed aside and removed only if it still is the lock judged stale, so two updaters started
// after a crash cannot both take it. They also refuse while install.sh runs, which changes the same folders;
// install.sh in turn refuses while the lock is held by a running updater.
import { access, link, readdir, readFile, readlink, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { createNew, errno, readSmall, syncDir } from './files.ts';
import type { Layout } from './paths.ts';
import { UpdateRefused } from './verify.ts';

/** The arguments of a process, from <proc>/<pid>/cmdline; null when it is gone. */
async function commandLine(proc: string, pid: number): Promise<string[] | null> {
    try {
        const text = await readFile(join(proc, String(pid), 'cmdline'), 'utf8');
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

/** The process id of a running install.sh, or null. */
export async function runningInstaller(proc: string): Promise<number | null> {
    let names: string[];
    try {
        names = await readdir(proc);
    } catch {
        return null;
    }
    for (const name of names) {
        if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
        const args = await commandLine(proc, Number(name));
        if (args && await isInstaller(proc, Number(name), args)) return Number(name);
    }
    return null;
}

/** The process id and command of the updater that holds the lock and runs; null when none does (or the lock is stale). */
export async function liveHolder(l: Layout): Promise<{ pid: number; command: string } | null> {
    const held = await readSmall(l.lockFile).catch(() => null);
    const [pid = 0, command = ''] = (held ?? '').trim().split(' ').map((w, i) => (i === 0 ? Number(w) : w)) as [number, string];
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return null;
    return isUpdater(await commandLine(l.proc, pid)) ? { pid, command } : null;
}

/** The lock is held by an updater that runs; holder is its command (apply, rollback, resume, prune). */
export class LockBusy extends UpdateRefused {
    readonly holder: string;
    constructor(message: string, holder: string) {
        super(0, message);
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
    const installer = await runningInstaller(l.proc);
    if (installer !== null) throw new UpdateRefused(0, `install.sh runs (process ${installer}); wait until it is done`);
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
        if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid && isUpdater(await commandLine(l.proc, pid))) busy(pid, held);
        if (await breakStaleLock(l, held)) {
            note(`removed a stale lock (${JSON.stringify(held.trim())}): its process is gone`);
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
