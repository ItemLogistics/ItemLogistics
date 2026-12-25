// The processes of a user, from <proc>. The updater touches the data folder only when no process of the service user is
// left, whatever unit started it.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errno } from './files.ts';
import type { Layout } from './paths.ts';

/** The numbers of the line Uid in a <proc>/<pid>/status: who started it (real), whom it runs as (effective), saved, file system. */
export const uidsIn = (status: string): number[] =>
    (/^Uid:[ \t]*(\d.*)$/m.exec(status)?.[1] ?? '').split(/\s+/).filter(Boolean).map(Number);

const ended = (status: string): boolean => /^State:\s*[ZXx]\b/m.test(status);

/** A file or folder of a process; null when the process ended meanwhile. Every other error is one. */
async function unlessGone<T>(read: Promise<T>): Promise<T | null> {
    try {
        return await read;
    } catch (error) {
        if (errno(error) === 'ENOENT' || errno(error) === 'ESRCH') return null;
        throw error;
    }
}

/** What one look at a process says: it runs and has the uid, it runs without it, it ended (with these threads), it is gone. */
type Look = 'left' | 'other' | `ended ${string}` | 'gone';

/**
 * A process that ended does not count, also when its parent has not asked for its result yet (a zombie). One whose
 * first thread ended looks the same, but counts while another thread runs.
 */
async function lookAt(folder: string, uid: number): Promise<Look> {
    const status = await unlessGone(readFile(join(folder, 'status'), 'utf8'));
    if (status === null) return 'gone';
    if (!uidsIn(status).includes(uid)) return 'other';
    if (!ended(status)) return 'left';
    const threads = await unlessGone(readdir(join(folder, 'task')));
    let gone = threads === null;
    for (const thread of threads ?? []) {
        const other = await unlessGone(readFile(join(folder, 'task', thread, 'status'), 'utf8'));
        if (other !== null && uidsIn(other).includes(uid) && !ended(other)) return 'left';
        // It may have started another thread after the list was read.
        gone ||= other === null;
    }
    return gone ? 'gone' : `ended ${threads!.join()}`;
}

/** So many passes in a row without a change, and so many at most. */
const QUIET = 2;
const PASSES = 20;

/**
 * The ids of the processes that have uid at any place of their line Uid. An empty list means that none is left. One
 * pass over <proc> cannot say that: a process may start another one after the list was read, and end before its turn.
 * So a pass counts only when no process of its list ended meanwhile, and only two of them in a row are enough: the
 * numbers start again at the lowest one, so a new process can be missing in the list that no longer has the old one.
 * When it does not get quiet, the processes that were last seen to end are given: something may be left.
 */
export async function appProcesses(l: Layout, uid: number): Promise<number[]> {
    let before = new Map<number, Look>();
    let changed: number[] = [];
    for (let pass = 0, quiet = 0; pass < PASSES; pass++) {
        const looks = new Map<number, Look>();
        const ids = (await readdir(l.proc)).filter((name) => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b);
        for (const id of ids) looks.set(id, await lookAt(join(l.proc, String(id)), uid));
        const left = ids.filter((id) => looks.get(id) === 'left');
        if (left.length > 0) return left;
        // One that ended may have done so after the list was read, unless the pass before saw it just the same.
        const now = ids.filter((id) => looks.get(id) !== 'other' && (looks.get(id) === 'gone' || looks.get(id) !== before.get(id)));
        if (now.length > 0) changed = now;
        quiet = now.length > 0 ? 0 : quiet + 1;
        if (quiet === QUIET) return [];
        before = looks;
    }
    return changed;
}
