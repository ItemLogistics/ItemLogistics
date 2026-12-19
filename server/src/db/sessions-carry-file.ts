// The sign-ins carried over a data rollback by the updater (#65 step 5b): <folder of the database>/.sessions-carry.json.
// A rollback, or the put-back after a failed update, brings back the data of a backup set, and with it the Sessions rows
// of that moment: a sign-out or a new stamp since then would count again. So the updater (root, update/sessions-carry.ts)
// reads the sign-ins of the data it replaces, marks every one that no longer counted there as ended, and leaves them in
// this file beside the restored database; the migrator (start mode, as the service user) puts them in at the next start.
// One definition of the file for both: its name, its format, the strict check of every line, and the applying.
//
// Format: JSON lines. The first is the header (CARRY_HEADER, exactly); then one line per row,
// {"Sessions":{...all ten columns...}} or {"NodeState":{"Key":...,"Value":...}} (only the keys of NODE_STATE_RESTART).
// The file holds row ids (hashes) only, never a token, like the database itself.
//
// Applying: the file is the truth for Sessions. Every row of the restored data's Sessions is replaced by the file's
// rows, the ended ones too: a row the newer data no longer had was deleted there (expired and cleaned up, or its user
// deleted), and must not come back. A row whose user is not in the restored data is skipped (it could never count, and
// it would break the foreign key). The carried NodeState keys are replaced the same way, other keys stay. A file that
// cannot be read or fails the check ends every live sign-in instead: a sign-out, never a revival. Before the transaction
// the file is renamed to CARRY_APPLYING (the folder synced), and that name is removed only after COMMIT: a start that a
// power cut, a full disk or a kill ends in between leaves it, and the next start, which cannot know whether the rows
// went in, ends every live sign-in and removes it. So a file is never applied twice, and never lost before its rows are
// in. After an older release ran on the database (the migrator deleted the live rows at this start, signin-data.ts),
// only the file's ended rows go in: its live ones are no fresher than those just deleted. Every transaction that uses
// the file (the rows put in, or every live sign-in ended instead) also drops the open notifications of the restored data
// (notify-data.ts, reason rollback): the newer data may have sent them, and the drop commits before the file goes.
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { dropOpen, logDropped, type Dropped } from './notify-data.ts';
import { NODE_STATE_RESTART } from './signin-data.ts';
import { all, int, run, scalar, withImmediate, type Db } from './sqlite.ts';

export const CARRY_FILE = '.sessions-carry.json';
/** The name the updater writes the file under before it renames it into place. */
export const CARRY_TEMP = '.sessions-carry.json.new';
/** The name the start renames the file to while it puts the rows in; one found at a start was cut short there. */
export const CARRY_APPLYING = '.sessions-carry.json.applying';
export const CARRY_HEADER = '{"carry":"sessions","format":1}';
/** About 190,000 rows; a bigger file is not one the updater wrote. */
export const CARRY_MAX_BYTES = 64 * 1024 * 1024;
const MAX_TEXT = 400;

/** The migrator's log (migrator.ts Log), named here so the updater, which uses this file too, needs no migrator. */
export type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number>) => void;

/** A row of Sessions in the file (the same shape as SessionRow of signin/rules.ts, which src/db does not import). */
export interface CarrySession {
    readonly Id: string;
    readonly UserId: number;
    readonly UserCreatedAt: string;
    readonly Stamp: string;
    readonly Persistent: number;
    readonly CreatedAt: number;
    readonly ExpiresAt: number;
    readonly RenewedAt: number;
    readonly EndedAt: number | null;
    readonly Bridged: number;
}

export interface CarryFact {
    readonly Key: string;
    readonly Value: string;
}

export interface Carry {
    readonly sessions: readonly CarrySession[];
    readonly facts: readonly CarryFact[];
}

const SESSION_COLUMNS = ['Id', 'UserId', 'UserCreatedAt', 'Stamp', 'Persistent', 'CreatedAt', 'ExpiresAt', 'RenewedAt', 'EndedAt', 'Bridged'];
const FACT_COLUMNS = ['Key', 'Value'];

const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const exactly = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
    const have = Object.keys(value);
    return have.length === keys.length && keys.every((k) => have.includes(k));
};
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_TEXT;
const whole = (value: unknown): value is number => Number.isSafeInteger(value);
const flag = (value: unknown): boolean => value === 0 || value === 1;

/** Whether a value is a row of Sessions with every column of the right type (as the file and the table hold it). */
export function isCarrySession(value: unknown): value is CarrySession {
    if (!record(value) || !exactly(value, SESSION_COLUMNS)) return false;
    const v = value;
    return typeof v.Id === 'string' && /^[0-9a-f]{64}$/.test(v.Id) && whole(v.UserId) && text(v.UserCreatedAt) && text(v.Stamp)
        && flag(v.Persistent) && whole(v.CreatedAt) && whole(v.ExpiresAt) && whole(v.RenewedAt)
        && (v.EndedAt === null || whole(v.EndedAt)) && flag(v.Bridged);
}

/** Whether a value is a carried NodeState row: one of NODE_STATE_RESTART with a text value. */
export function isCarryFact(value: unknown): value is CarryFact {
    return record(value) && exactly(value, FACT_COLUMNS) && typeof value.Key === 'string'
        && NODE_STATE_RESTART.includes(value.Key) && text(value.Value);
}

/** A row with its columns in the table's order and nothing else (node:sqlite rows, parsed JSON). */
const session = (r: CarrySession): CarrySession => ({
    Id: r.Id, UserId: r.UserId, UserCreatedAt: r.UserCreatedAt, Stamp: r.Stamp, Persistent: r.Persistent,
    CreatedAt: r.CreatedAt, ExpiresAt: r.ExpiresAt, RenewedAt: r.RenewedAt, EndedAt: r.EndedAt, Bridged: r.Bridged,
});

/** The file's text. */
export function carryText(carry: Carry): string {
    const lines = [CARRY_HEADER];
    for (const s of carry.sessions) lines.push(JSON.stringify({ Sessions: session(s) }));
    for (const f of carry.facts) lines.push(JSON.stringify({ NodeState: { Key: f.Key, Value: f.Value } }));
    return `${lines.join('\n')}\n`;
}

export class CarryInvalid extends Error {}

/** The rows of the file's text; CarryInvalid for anything that is not exactly what carryText writes. */
export function parseCarry(content: string): Carry {
    if (!content.endsWith('\n')) throw new CarryInvalid('the file does not end with a line break (cut short?)');
    const lines = content.slice(0, -1).split('\n');
    if (lines[0] !== CARRY_HEADER) throw new CarryInvalid('the first line is not the header of this format');
    const sessions: CarrySession[] = [];
    const facts: CarryFact[] = [];
    const ids = new Set<string>();
    const keys = new Set<string>();
    for (let i = 1; i < lines.length; i++) {
        let value: unknown;
        try {
            value = JSON.parse(lines[i]!);
        } catch {
            throw new CarryInvalid(`line ${i + 1} is not JSON`);
        }
        if (record(value) && exactly(value, ['Sessions']) && isCarrySession(value.Sessions) && !ids.has(value.Sessions.Id)) {
            ids.add(value.Sessions.Id);
            sessions.push(session(value.Sessions));
        } else if (record(value) && exactly(value, ['NodeState']) && isCarryFact(value.NodeState) && !keys.has(value.NodeState.Key)) {
            keys.add(value.NodeState.Key);
            facts.push({ Key: value.NodeState.Key, Value: value.NodeState.Value });
        } else {
            throw new CarryInvalid(`line ${i + 1} is not a row of Sessions or a carried NodeState key (or names one twice)`);
        }
    }
    return { sessions, facts };
}

/** The file's text, read without following a link; at most CARRY_MAX_BYTES of UTF-8. */
function readCarryFile(path: string): string {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new CarryInvalid('it is not a regular file');
        if (stat.size > CARRY_MAX_BYTES) throw new CarryInvalid(`it is bigger than ${CARRY_MAX_BYTES} bytes`);
        return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd));
    } finally {
        closeSync(fd);
    }
}

const exists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** Syncs a folder, so a rename or removal in it survives a power cut. */
function syncFolder(folder: string): void {
    const fd = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

/** Puts the file's rows in, replacing Sessions and the carried keys, and drops the open notifications; one transaction. */
function replaceRows(db: Db, carry: Carry, now: number): { carried: { count: number; skipped: number }; dropped: Dropped | null } {
    return withImmediate(db, () => {
        const users = new Set(all(db, 'SELECT Id FROM Users').map((r) => Number(r.Id)));
        run(db, 'DELETE FROM Sessions');
        run(db, `DELETE FROM NodeState WHERE Key IN (${NODE_STATE_RESTART.map(() => '?').join(', ')})`, ...NODE_STATE_RESTART);
        const insert = db.prepare('INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, '
            + 'RenewedAt, EndedAt, Bridged) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        let count = 0;
        for (const s of carry.sessions) {
            if (!users.has(s.UserId)) continue;
            insert.run(s.Id, int(s.UserId), s.UserCreatedAt, s.Stamp, int(s.Persistent), int(s.CreatedAt), int(s.ExpiresAt),
                int(s.RenewedAt), s.EndedAt === null ? null : int(s.EndedAt), int(s.Bridged));
            count++;
        }
        for (const f of carry.facts) run(db, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', f.Key, f.Value);
        return { carried: { count, skipped: carry.sessions.length - count }, dropped: dropOpen(db, 'rollback', now) };
    });
}

/** Ends every live sign-in and drops the open notifications, in one transaction. */
const endAll = (db: Db, now: number): { ended: number; dropped: Dropped | null } =>
    withImmediate(db, () => ({
        ended: run(db, 'UPDATE Sessions SET EndedAt = ? WHERE EndedAt IS NULL', int(now)), dropped: dropOpen(db, 'rollback', now),
    }));

/** Removes the carry file under the names given; true when none of them is left. */
function removeCarry(folder: string, names: readonly string[], log: Log): boolean {
    try {
        for (const name of names) rmSync(join(folder, name), { force: true });
        syncFolder(folder);
        return true;
    } catch (error) {
        log('error', 'sessions-carry-stays', {
            folder, reason: (error as Error).message, note: 'the next start ends every live sign-in and drops the open notifications for it',
        });
        return false;
    }
}

export interface ApplyOptions {
    readonly now?: number;
    /**
     * The migrator deleted the live sign-ins at this start because an older release ran on the database. A carry file
     * then was written for that older release, which never reads it (by an updater that did not yet leave it out):
     * its live rows date from before the older release ran and must not come back. Its ended rows still go in, so a
     * sign-out made then keeps counting (a missing row could be bridged again from an old cookie, an ended one not).
     */
    readonly olderReleaseRan?: boolean;
}

/**
 * At a start (migrator, mode start, the database ready and of this release): applies <folder>/.sessions-carry.json if
 * there is one, after ending every live sign-in if a start before was cut short while it applied one (CARRY_APPLYING).
 * Logs sessions-carried {count, skipped}, or an error and the live sign-ins it ended instead, and notify-dropped after
 * either. Throws only when even ending the sign-ins failed: then the app must not start on sign-ins that may have been
 * ended since.
 */
export function applyCarry(db: Db, folder: string, log: Log, options: ApplyOptions = {}): void {
    const path = join(folder, CARRY_FILE);
    const applying = join(folder, CARRY_APPLYING);
    const cutShort = exists(applying);
    if (!cutShort && !exists(path)) return;
    if (scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'Sessions'") !== 1) return;
    const now = options.now ?? Date.now();
    if (cutShort) {
        const { ended, dropped } = endAll(db, now);
        log('error', 'sessions-carry-cut-short', {
            file: applying, ended,
            note: 'a start was ended while it put carried sign-ins in, so whether they went in is not known: every live '
                + 'sign-in was ended (everybody signs in again)',
        });
        logDropped(log, dropped);
        if (!removeCarry(folder, [CARRY_APPLYING], log) || !exists(path)) return;
    }
    let reason: string;
    try {
        renameSync(path, applying);
        syncFolder(folder);
        let carry = parseCarry(readCarryFile(applying));
        if (options.olderReleaseRan) {
            const ended = carry.sessions.filter((s) => s.EndedAt !== null);
            log('warn', 'sessions-carry-ended-only', {
                live: carry.sessions.length - ended.length,
                note: 'an older release ran on this database since the file was written: only its ended sign-ins go in',
            });
            carry = { sessions: ended, facts: [] };
        }
        const { carried, dropped } = replaceRows(db, carry, now);
        log('info', 'sessions-carried', carried);
        logDropped(log, dropped);
        removeCarry(folder, [CARRY_APPLYING], log);
        return;
    } catch (error) {
        reason = (error as Error).message;
    }
    const { ended, dropped } = endAll(db, now);
    log('error', 'sessions-carry-refused', {
        file: path, reason, ended, note: 'the file was not used: every live sign-in was ended instead (everybody signs in again)',
    });
    logDropped(log, dropped);
    // Under either name: the rename itself may be what failed.
    removeCarry(folder, [CARRY_APPLYING, CARRY_FILE], log);
}
