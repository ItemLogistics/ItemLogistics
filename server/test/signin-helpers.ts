// Helpers of the sign-in tests (signin-*.test.ts, server-suite.ts): a database file of this release (current.sql) in
// WAL mode with synthetic accounts, direct reads and writes of its rows, and a clock the tests move.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { int, runScript } from '../src/db/sqlite.ts';
import type { Writer } from '../src/audit/who.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import type { SessionRow } from '../src/signin/rules.ts';
import { CURRENT_SQL, tempFolder } from './db-helpers.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** The tests' "now": 2026-12-15 12:00 UTC. */
export const NOW = Date.UTC(2026, 11, 15, 12);

/** alex: an admin with a stamp; sam: staff without a stamp (made before stamps); kim: a suspended viewer. */
export const ALEX = { id: 1, username: 'alex', stamp: 'S1', createdAt: '2026-01-02 03:04:05' };
export const SAM = { id: 2, username: 'sam', stamp: null, createdAt: '2026-01-03T03:04:05.1234567Z' };
export const KIM = { id: 3, username: 'kim', stamp: 'K1', createdAt: '2026-01-04 03:04:05.5' };

// The tests' own connections wait for a lock as the app's do: a server under test with --db also runs the notification
// sender, which writes on every tick and on the clean-up timer.
export const open = (file: string, foreignKeys = false): DatabaseSync =>
    new DatabaseSync(file, { enableForeignKeyConstraints: foreignKeys, timeout: 5_000 });

/** Runs statements on the file and closes it again. */
export function write(file: string, ...statements: [string, ...(string | number | bigint | null)[]][]): void {
    const db = open(file);
    try {
        for (const [sql, ...params] of statements) db.prepare(sql).run(...params.map((p) => (typeof p === 'number' ? int(p) : p)));
    } finally {
        db.close();
    }
}

export function sessions(file: string, where = '1 = 1'): SessionRow[] {
    const db = open(file);
    try {
        return db.prepare(`SELECT * FROM Sessions WHERE ${where} ORDER BY CreatedAt, Id`).all() as unknown as SessionRow[];
    } finally {
        db.close();
    }
}

/** The NodeState facts of the sign-ins: without the marks of the notifications (notify.*, m0004, also in current.sql; mail.*). */
export function nodeState(file: string): Record<string, string> {
    const db = open(file);
    try {
        const rows = db.prepare("SELECT Key, Value FROM NodeState WHERE Key NOT LIKE 'notify.%' AND Key NOT LIKE 'mail.%'").all() as { Key: string; Value: string }[];
        return Object.fromEntries(rows.map((r) => [r.Key, r.Value]));
    } finally {
        db.close();
    }
}

/** A database file of this release with the three accounts; WAL as the server keeps it. */
export function signinDb(t: { after(fn: () => void): void }, options: { wal?: boolean; sessions?: boolean } = {}): string {
    const file = join(tempFolder(t), 'inventory.db');
    const db = open(file);
    try {
        if (options.wal ?? true) db.prepare('PRAGMA journal_mode = WAL').get();
        runScript(db, readFileSync(CURRENT_SQL, 'utf8'));
        if (options.sessions === false) runScript(db, 'DROP TABLE Sessions;\nDROP TABLE NodeState;');
        const add = db.prepare('INSERT INTO Users (Id, Username, FirstName, LastName, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) '
            + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        add.run(int(ALEX.id), ALEX.username, 'Alex', 'Admin', 'x', int(0), int(1), ALEX.createdAt, ALEX.stamp);
        add.run(int(SAM.id), SAM.username, null, ' ', 'y', int(3), int(1), SAM.createdAt, SAM.stamp);
        add.run(int(KIM.id), KIM.username, 'Kim', null, 'z', int(2), int(0), KIM.createdAt, KIM.stamp);
    } finally {
        db.close();
    }
    return file;
}

/** A row of Sessions written directly (for states the service never makes itself, or makes only over time). */
export function addSession(file: string, row: Partial<SessionRow> & Pick<SessionRow, 'Id' | 'UserId'>): void {
    const account = [ALEX, SAM, KIM].find((a) => a.id === row.UserId);
    const full: SessionRow = {
        UserCreatedAt: account?.createdAt ?? '2026-01-01 00:00:00', Stamp: account?.stamp ?? '', Persistent: 0, CreatedAt: NOW,
        ExpiresAt: NOW + 8 * HOUR, RenewedAt: NOW, EndedAt: null, Bridged: 0, ...row,
    };
    write(file, ['INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', full.Id, full.UserId, full.UserCreatedAt, full.Stamp, full.Persistent, full.CreatedAt,
    full.ExpiresAt, full.RenewedAt, full.EndedAt, full.Bridged]);
}

/** A clock the test sets and moves. */
export function clock(start = NOW): { now: () => number; set(ms: number): void; add(ms: number): void } {
    let at = start;
    return { now: () => at, set: (ms) => (at = ms), add: (ms) => (at += ms) };
}

// The holder of holdLock: its own thread, so that a wait for the lock here (node:sqlite blocks) does not keep it held.
const HOLDER = `const { parentPort, workerData } = require('node:worker_threads');
const db = new (require('node:sqlite').DatabaseSync)(workerData.file);
db.prepare('BEGIN IMMEDIATE').run();
parentPort.postMessage('held');
Atomics.wait(workerData.gate, 0, 0, workerData.ms);
db.prepare('COMMIT').run();
db.close();`;

/** The access of a file that notes how long each of its writes may wait. */
export function notedAccess(file: string): { access: DbAccess; waits: (number | undefined)[]; named: Writer[] } {
    const waits: (number | undefined)[] = [], named: Writer[] = [];
    const db = dbAccess(file);
    return { access: { ...db, write: (who, body, o) => (waits.push(o?.deadlineMs), named.push(who), db.write(who, body, o)) }, waits, named };
}

/** A write lock of another program: `gone` resolves once it ended, and so does release(), which ends it. */
export interface HeldLock {
    readonly gone: Promise<void>;
    release(): Promise<void>;
}
/** The longest a lock is held that nobody releases. */
const LOCK_CAP_MS = 120_000;
const lockGate = (): Int32Array => new Int32Array(new SharedArrayBuffer(4));
const releaser = (gate: Int32Array, gone: Promise<void>) => (): Promise<void> => {
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    return gone;
};

/** Another program's write lock on the file until it is released, or for `ms`; resolves once it is held. */
export async function holdLock(file: string, ms = LOCK_CAP_MS): Promise<HeldLock> {
    const gate = lockGate();
    const worker = new Worker(HOLDER, { eval: true, workerData: { file, ms, gate } });
    const gone = new Promise<void>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', () => resolve());
    });
    await new Promise<void>((resolve, reject) => {
        worker.once('message', () => resolve());
        gone.then(() => reject(new Error('the lock holder ended before it held the lock')), reject);
    });
    return { gone, release: releaser(gate, gone) };
}

// The holder of readyLock: the file is opened at once, the lock taken on the message 'take'; 'end' ends it without.
const READY_HOLDER = `const { parentPort, workerData } = require('node:worker_threads');
const db = new (require('node:sqlite').DatabaseSync)(workerData.file);
parentPort.once('message', (message) => {
    if (message === 'take') {
        db.prepare('BEGIN IMMEDIATE').run();
        parentPort.postMessage('held');
        Atomics.wait(workerData.gate, 0, 0, workerData.ms);
        db.prepare('COMMIT').run();
    }
    db.close();
    parentPort.close();
});
parentPort.postMessage('open');`;

/**
 * holdLock with the thread started and the file opened beforehand: take() holds the write lock within
 * milliseconds, as a thread's start may take longer than a test's window on a busy machine. release() ends the
 * thread, also when the lock was never taken.
 */
export async function readyLock(file: string, ms = LOCK_CAP_MS): Promise<{ take(): Promise<HeldLock>; release(): Promise<void> }> {
    const gate = lockGate();
    const worker = new Worker(READY_HOLDER, { eval: true, workerData: { file, ms, gate } });
    const gone = new Promise<void>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', () => resolve());
    });
    const next = (): Promise<void> => new Promise<void>((resolve, reject) => {
        worker.once('message', () => resolve());
        gone.then(() => reject(new Error('the lock holder ended early')), reject);
    });
    await next();
    const release = (): Promise<void> => {
        worker.postMessage('end');
        return releaser(gate, gone)();
    };
    return {
        release,
        async take() {
            const held = next();
            worker.postMessage('take');
            await held;
            return { gone, release };
        },
    };
}

/** One cookie written in other ways that a lax reader would take for the same. */
export function spellings(value: string): string[] {
    const [day, nonce, mac] = value.split('.') as [string, string, string];
    const last = mac.at(-1)!;
    // the MAC's 43rd base64url character carries 2 unused low bits: change them and the bytes stay the same
    const index = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.indexOf(last);
    const sameBytes = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[(index & ~3) | ((index + 1) & 3)]!;
    return [`${day}.${nonce}.${mac}!`, `${day}.${nonce}.${mac}.`, `${day}.${nonce}.${mac}=`, `${day}.${nonce}.${mac} x`,
        `${day}.${nonce}.${mac.slice(0, -1)}${sameBytes}`, `0${day}.${nonce}.${mac}`, `${day}.0.${nonce}.${mac}`,
        `${day}.${nonce}=.${mac}`, `+${day}.${nonce}.${mac}`, `${day}.${nonce}.${mac}`.toUpperCase(), `"${value}"`, `${day}%2E${nonce}.${mac}`];
}
