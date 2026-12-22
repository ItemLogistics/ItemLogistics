// Databases with sign-ins for the tests of the carry over a data rollback (db-carry.test.ts,
// update-sessions-carry.test.ts): a database file of this release with synthetic accounts, Sessions rows and NodeState
// facts, and reading them back. Every value is made up here.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/migrator.ts';
import type { CarrySession } from '../src/db/sessions-carry-file.ts';
import { int } from '../src/db/sqlite.ts';
import { historyDb } from './db-helpers.ts';

/** The Id of a test row: the hex SHA-256 of a label, as a real Id is of a token. */
export const sid = (label: string): string => createHash('sha256').update(label).digest('hex');

export const CREATED = '2026-01-02 03:04:05';

export interface Account {
    readonly Id: number;
    readonly Username: string;
    readonly SecurityStamp: string | null;
    readonly IsActive?: number;
    readonly CreatedAt?: string;
}

/** A Sessions row of an account made at CREATED, signed in with `stamp`; live unless ended. */
export const session = (label: string, user: number, stamp: string, ended: number | null = null): CarrySession => ({
    Id: sid(label), UserId: user, UserCreatedAt: CREATED, Stamp: stamp, Persistent: 1, CreatedAt: 1_000, ExpiresAt: 9_000_000_000_000,
    RenewedAt: 1_000, EndedAt: ended, Bridged: 0,
});

let template: Buffer | undefined;

/** A database file of this release: every migration, no rows. Made once, then copied. */
export function headDbFile(file: string): void {
    if (!template) {
        const dir = mkdtempSync(join(tmpdir(), 'carry-test-'));
        try {
            historyDb('05923f4', join(dir, 'inventory.db'), false);
            if (migrate(join(dir, 'inventory.db'), { mode: 'start', log: () => {} }) !== 0) throw new Error('the template did not migrate');
            template = readFileSync(join(dir, 'inventory.db'));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    writeFileSync(file, template);
}

export interface Rows {
    readonly users?: readonly Account[];
    readonly sessions?: readonly CarrySession[];
    readonly facts?: Readonly<Record<string, string>>;
}

/** Writes accounts, sign-ins and facts into an open database (foreign keys off, as Node opens it). */
export function insertRows(db: DatabaseSync, rows: Rows): void {
    for (const u of rows.users ?? []) {
        db.prepare('INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) VALUES (?, ?, ?, 2, ?, ?, ?)')
            .run(int(u.Id), u.Username, 'x', int(u.IsActive ?? 1), u.CreatedAt ?? CREATED, u.SecurityStamp);
    }
    for (const s of rows.sessions ?? []) {
        db.prepare('INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged) '
            + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(s.Id, int(s.UserId), s.UserCreatedAt, s.Stamp, int(s.Persistent), int(s.CreatedAt), int(s.ExpiresAt), int(s.RenewedAt),
                s.EndedAt === null ? null : int(s.EndedAt), int(s.Bridged));
    }
    for (const [key, value] of Object.entries(rows.facts ?? {})) db.prepare('INSERT INTO NodeState (Key, Value) VALUES (?, ?)').run(key, value);
}

/** Runs statements on a database file and closes it. */
export function onDb(file: string, body: (db: DatabaseSync) => void): void {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        body(db);
    } finally {
        db.close();
    }
}

/** A database file of this release with the rows given. */
export function signInDb(file: string, rows: Rows): void {
    headDbFile(file);
    onDb(file, (db) => insertRows(db, rows));
}

/**
 * Every Sessions row of a database file, by Id, and its NodeState facts but those of the notifications (notify.* and mail.*,
 * m0004): a carry file never holds them, and db-m0004.test.ts checks what applying one does to the queue.
 */
export function signInsOf(file: string): { sessions: CarrySession[]; facts: Record<string, string> } {
    const db = new DatabaseSync(file);
    try {
        const sessions = db.prepare('SELECT * FROM Sessions ORDER BY Id').all().map((r) => ({ ...r }) as unknown as CarrySession);
        const facts = Object.fromEntries(db.prepare("SELECT Key, Value FROM NodeState WHERE Key NOT LIKE 'notify.%' AND Key NOT LIKE 'mail.%' ORDER BY Key").all()
            .map((r) => [r.Key, r.Value]));
        return { sessions, facts: facts as Record<string, string> };
    } finally {
        db.close();
    }
}
