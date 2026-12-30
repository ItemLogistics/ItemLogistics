// state.json, the record of an open apply or rollback (docs/offline-updates.md, section 4.4): written atomically at
// every step (a temporary file, synced, renamed over the old one, the folder synced) and removed when the run ends.
// It holds the command, the step reached, the from and to versions and the name of the run's backup set, nothing else:
// every path is derived from these validated values. The resume unit reads it before the app starts (resume.ts).
//
//   { "format": 1, "command": "apply", "step": "switch", "from": "<version>", "to": "<version>",
//     "set": "<from>-to-<to>-<UTC time>" | null }
//
// The steps, in the order a run reaches them:
//   verify, stage, unpack   before the app stops; resume removes .incoming-* and staging
//   stop, backup, switch    the app is stopped and the data folder untouched; resume puts current and the units back
//   restore, start, back    the data may have changed (a rollback's data, the new version started, a way back begun);
//                           resume goes back as step 8 does, the data of the set included
//   healthy                 the new release ran healthy; resume finishes step 7 and never goes back
//   finish, back-done, restored   nothing is left to put back
import { rm } from 'node:fs/promises';
import { LICENCE_KEY_FILE } from '../db/licence-key-file.ts';
import { copiesFolder, databaseForWords, SQLITE, type Database } from './database.ts';
import { errno, readSmall, syncDir, writeAtomic } from './files.ts';
import { DOCS, type Layout } from './paths.ts';
import { isVersion } from './rules.ts';
import { UpdateRefused } from './verify.ts';

export const STEPS = [
    'verify', 'stage', 'unpack', 'stop', 'backup', 'switch', 'restore', 'start', 'healthy', 'finish',
    'back', 'back-done', 'restored',
] as const;
export type Step = typeof STEPS[number];
export type Command = 'apply' | 'rollback';

export const BEFORE_STOP: readonly Step[] = ['verify', 'stage', 'unpack'];
export const STOPPED: readonly Step[] = ['stop', 'backup', 'switch'];
export const TOUCHED: readonly Step[] = ['restore', 'start', 'back'];
export const SETTLED: readonly Step[] = ['finish', 'back-done', 'restored'];
/** A run that failed at one of these steps stays open in state.json: its files may be half put back. */
export const LEFT_OPEN: readonly Step[] = [...STOPPED, ...TOUCHED];
/**
 * The steps at which the app may start while apply or rollback holds the lock: before the stop (it still runs, a crash
 * restarts it), when the run starts it itself (start, back-done) and once it runs healthy again. At every other step
 * files are being changed, and the resume unit keeps the app down.
 */
export const APP_MAY_START: readonly Step[] = [...BEFORE_STOP, 'start', 'healthy', 'finish', 'back-done', 'restored'];

export interface RunRecord {
    readonly format: 1;
    readonly command: Command;
    readonly step: Step;
    readonly from: string;
    readonly to: string;
    readonly set: string | null;
}

const KEYS = ['format', 'command', 'step', 'from', 'to', 'set'];
const STAMP = /^\d{8}T\d{6}Z$/;

/** A state.json that cannot be trusted: the resume refuses it, so the app does not start on a half-changed server. */
export class StateInvalid extends UpdateRefused {
    readonly why: string;
    constructor(l: Layout, why: string, database = SQLITE) {
        super(0, `${l.stateFile} is not valid (${why}). An update or rollback did not end and its record cannot be `
            + 'trusted, so nothing was changed and the app does not start. By hand: read the newest run log in '
            + `${l.state}; point ${l.current} at the release that ran before it; if the new release had started, put `
            + `the run's backup set in ${l.backups} back: ${restoreByHand(l, '<set>', database)}; then remove ${l.stateFile} and `
            + `start the app (docs/updating.md, "When resume fails", at ${DOCS}).`, { code: 'open' });
        this.why = why;
    }
}

/** The licence keys in the database may need the one that is there. */
const KEEP_KEY = `, but keep a ${LICENCE_KEY_FILE} that is there`;

/**
 * How to put a backup set's data back by hand. The live -wal, -shm and -journal files go first: a -wal of the newer
 * version left beside the restored database would be replayed onto it. With PostgreSQL the set has no database, and an inventory.db
 * in the data folder is not the data.
 */
export const restoreByHand = (l: Layout, setDir: string, database: Database): string => (database.kind === 'postgres'
    ? `copy the files of the data/ folder of ${setDir} into ${l.data} (owner itemlogistics${KEEP_KEY}) and of its ca/ folder into ${l.ca} `
    + '(owner root); backup.json names each file\'s owner and mode; '
    + `the database (${database.place}) was not changed by the updater and stays as it is, and a copy from before a change of its tables, if `
    + `the app made one, is in ${copiesFolder(l)}`
    : `delete inventory.db, inventory.db-wal, inventory.db-shm and inventory.db-journal in ${l.data}, then copy the `
    + `inventory.db* files of ${setDir} in (owner itemlogistics); copy the files of its data/ folder into ${l.data} `
    + `(owner itemlogistics${KEEP_KEY}) and of its ca/ folder into ${l.ca} (owner root); backup.json names each file's owner and mode`);

/** The record as written: fixed key order, one object per line. */
export const stateText = (r: RunRecord): string =>
    `${JSON.stringify({ format: 1, command: r.command, step: r.step, from: r.from, to: r.to, set: r.set })}\n`;

/** Checks a state.json's text strictly: exactly the keys above, known values, a set named after its from and to. */
export function parseState(l: Layout, text: string): RunRecord {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new StateInvalid(l, 'not JSON');
    }
    const o = value as Record<string, unknown>;
    if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new StateInvalid(l, 'not a JSON object');
    const keys = Object.keys(o);
    if (keys.length !== KEYS.length || !KEYS.every((k) => keys.includes(k))) throw new StateInvalid(l, `its fields are ${keys.join(', ')}`);
    if (o.format !== 1) throw new StateInvalid(l, `format ${JSON.stringify(o.format)}`);
    if (o.command !== 'apply' && o.command !== 'rollback') throw new StateInvalid(l, 'an unknown command');
    if (!STEPS.includes(o.step as Step)) throw new StateInvalid(l, 'an unknown step');
    if (!isVersion(o.from) || !isVersion(o.to)) throw new StateInvalid(l, 'from or to is not a version');
    const set = o.set;
    if (set !== null) {
        const prefix = `${o.from}-to-${o.to}-`;
        if (typeof set !== 'string' || !set.startsWith(prefix) || !STAMP.test(set.slice(prefix.length))) {
            throw new StateInvalid(l, 'the backup set is not one of this run');
        }
    }
    if (set === null && !([...BEFORE_STOP, 'stop', 'back', 'back-done', 'restored'] as Step[]).includes(o.step as Step)) {
        throw new StateInvalid(l, `the step ${o.step as string} without a backup set`);
    }
    return { format: 1, command: o.command, step: o.step as Step, from: o.from as string, to: o.to as string, set };
}

/** The open run, or null when there is none. Read without following a link; anything odd is a StateInvalid. */
export async function readState(l: Layout): Promise<RunRecord | null> {
    // Which set the run made is not known then, so what to do by hand is told for the database of now
    const invalid = async (why: string) => new StateInvalid(l, why, await databaseForWords(l));
    let text: string | null;
    try {
        text = await readSmall(l.stateFile, 4096);
    } catch (error) {
        throw await invalid(errno(error) === 'ELOOP' ? 'a symbolic link' : (error as Error).message);
    }
    try {
        return text === null ? null : parseState(l, text);
    } catch (error) {
        throw error instanceof StateInvalid ? await invalid(error.why) : error;
    }
}

/** Refuses a new apply or rollback while a run is open: resume first, the run is never retried by itself. */
export async function refuseOpen(l: Layout): Promise<void> {
    const open = await readState(l);
    if (open) {
        throw new UpdateRefused(0, `an earlier ${open.command} ${open.from} -> ${open.to} did not end (it stopped after the `
            + `step ${open.step}); run: sudo itemlogistics-update resume (it also runs before the app starts)`, { code: 'open' });
    }
}

/** Ends the record of a run, and the sign-ins it kept for a restore that might be cut (sessions-carry.ts). */
export async function clearState(l: Layout): Promise<void> {
    await rm(l.stateFile, { force: true });
    await rm(l.carryFile, { force: true });
    await syncDir(l.state);
}

/** The run's own record: each step written through Env.record, removed at the end (unless left open, locked.ts). */
export class RunState {
    private current: RunRecord | null = null;
    private readonly l: Layout;
    private command: Command;

    constructor(l: Layout, command: Command) {
        this.l = l;
        this.command = command;
    }

    /** The step last written, or null before the first. */
    get step(): Step | null {
        return this.current?.step ?? null;
    }

    get record(): RunRecord | null {
        return this.current;
    }

    /** Writes the step; detail may name from, to (first step) and set (once the backup set is complete). */
    async write(step: Step, detail: Readonly<Record<string, string>>): Promise<void> {
        const from = detail.from ?? this.current?.from;
        const to = detail.to ?? this.current?.to;
        if (!from || !to) throw new Error(`the step ${step} was recorded before the versions were known`);
        const next: RunRecord = { format: 1, command: this.command, step, from, to, set: detail.set ?? this.current?.set ?? null };
        parseState(this.l, stateText(next));
        // A new run: sign-ins kept by an earlier run (its record removed by hand) are not this run's.
        if (this.current === null) await rm(this.l.carryFile, { force: true });
        await writeAtomic(this.l.stateFile, stateText(next), 0o600);
        this.current = next;
    }

    /** Takes over an open run's record (resume): its later steps are written on top of it. */
    adopt(record: RunRecord): void {
        this.command = record.command;
        this.current = record;
    }

    async clear(): Promise<void> {
        if (this.current === null) return;
        await clearState(this.l);
        this.current = null;
    }
}
