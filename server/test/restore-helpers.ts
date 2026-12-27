// A site and its backups for the tests of a restore (restore-*.test.ts, settings-database.test.ts); without a backup and what is about the
// file it is for a test on both databases too: the data in use in WAL
// mode with one item, "Screws", backups of it with changes, and the children, which a test can stop at a known point.
import assert from 'node:assert/strict';
import { spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { SpaceProbe } from '../src/db/backup.ts';
import { placeAt } from '../src/db/place.ts';
import { runner, spawnServer, type Spawn } from '../src/restore/children.ts';
import { restoreInto, type Limits, type Outcome } from '../src/restore/run.ts';
import { consume } from '../src/stock/consume.ts';
import { execute, fileOf, folderOf, POSTGRES, type At } from './any-db.ts';
import { fileHash } from './db-helpers.ts';
import { open } from './signin-helpers.ts';
import { stock } from './stock-helpers.ts';

export const PLENTY = 1_000_000;
const CHILD = fileURLToPath(new URL('restore-child.ts', import.meta.url));

export type Line = { level: string; msg: string; [field: string]: unknown };
export interface Children {
    /** The restore command with its stops (restore-child.ts); at: called when it waits at one */
    readonly env?: Record<string, string>;
    readonly at?: (child: ChildProcess) => void | Promise<void>;
    /** Every child as it starts, by its command */
    readonly started?: (command: string, child: ChildProcess) => void;
}

export interface RestoreOptions extends Children {
    readonly limits?: Partial<Limits>;
    readonly statfs?: SpaceProbe;
}

/** The spawn of children.ts with a test's stops. */
export function testSpawn({ env, at, started }: Children): Spawn {
    return (args, given) => {
        const child = env === undefined || args[0] !== 'restore' ? spawnServer(args, given)
            : spawnProcess(process.execPath, [CHILD, ...args], { env: { ...given, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
        started?.(args[0]!, child);
        if (at !== undefined) child.stdout!.on('data', (text) => {
            if (String(text).includes('"event":"at"')) void at(child);
        });
        return child;
    };
}

/** One value of the database. */
export function value(at: At, sql: string): unknown {
    const place = placeAt(at), db = place.kind === 'sqlite' ? new DatabaseSync(place.file, { timeout: 5_000 }) : open(place);
    try {
        return Object.values(db.prepare(sql).get() ?? {})[0] ?? null;
    } finally {
        db.close();
    }
}
/** Statements on a database, foreign keys off. */
export function change(at: At, sql: string): void {
    const db = open(at);
    try {
        execute(db, sql);
    } finally {
        db.close();
    }
}
/** Less than this release needs, so that a backup has to be brought up to date. */
export const NO_INDEX = 'DROP INDEX IX_ActivityLogs_Timestamp;';
/** What a version before 1.0 left: its list of migrations has other names. */
export const BEFORE_1_0 = "DELETE FROM SchemaMigrations; INSERT INTO SchemaMigrations VALUES ('m0018_installed_for', '2026-12-24 00:00:00');";
export const intact = (file: string): void => assert.equal(value(file, 'PRAGMA integrity_check'), 'ok', file);

/** Overwrites the first page of a table, or the last one of its rows, as a bad disk does; the -wal file is emptied first. */
export function damageTable(file: string, table: string, which: 'root' | 'last page' = 'root'): void {
    value(file, 'PRAGMA wal_checkpoint(TRUNCATE)');
    let page = Number(value(file, `SELECT rootpage FROM sqlite_master WHERE name = '${table}'`));
    const size = Number(value(file, 'PRAGMA page_size'));
    const fd = openSync(file, 'r+');
    try {
        // A page of type 5 has only pages below it, and names the last one from its eighth byte on
        for (const head = Buffer.alloc(12); which === 'last page'; page = head.readUInt32BE(8)) {
            readSync(fd, head, 0, 12, (page - 1) * size);
            if (head[0] !== 5) break;
        }
        writeSync(fd, Buffer.alloc(size, 0xab), 0, size, (page - 1) * size);
    } finally {
        closeSync(fd);
    }
}

/** A copy of the data in use as it is now, changed; in a folder of its own as an upload is. */
export function backupOf(live: string, sql?: string): string {
    const own = join(dirname(live), 'work', randomUUID());
    mkdirSync(own, { recursive: true });
    const file = join(own, 'upload.db');
    const db = open(live);
    try {
        db.prepare('VACUUM INTO ?').run(file);
    } finally {
        db.close();
    }
    if (sql !== undefined) change(file, sql);
    return file;
}

export function site(t: { after(fn: () => void): void }) {
    const s = stock(t);
    const live = s.file, folder = folderOf(live), work = join(folder, 'work');
    const screws = s.consumable('Screws', PLENTY);
    const lines: Line[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push({ level, msg, ...fields });
    mkdirSync(work);
    const self = {
        ...s, live, folder, screws, lines, log,
        /** Of a SQLite file */
        bak: POSTGRES ? '' : `${fileOf(live)}.bak`,
        backup: (sql?: string): string => backupOf(fileOf(live), sql),
        /** The same file once more, as a restore changes it */
        again(file: string): string {
            const own = join(work, randomUUID());
            mkdirSync(own);
            copyFileSync(file, join(own, 'upload.db'));
            return join(own, 'upload.db');
        },
        restore: (upload: string, { limits, statfs, ...children }: RestoreOptions = {}): Promise<Outcome> => restoreInto(fileOf(live), upload, {
            log, run: runner(log, testSpawn(children)), ...(limits === undefined ? {} : { limits }), ...(statfs === undefined ? {} : { statfs }),
        }),
        consume: (access = s.access) => s.book((c) => void consume(c, { itemId: screws, quantity: 1, notes: null, jobNumber: null, clientId: null, usedBy: null }), { access }),
        quantity: (file: At = live): number => Number(value(file, `SELECT Quantity FROM InventoryItems WHERE Id = ${screws}`)),
        /** The files of the safety copy that are there */
        copies: (): string[] => readdirSync(folder).filter((n) => n.includes('.bak')).sort(),
        /** An earlier .bak that must stay as it is */
        oldBak(): string {
            change(self.backup(), 'SELECT 1');
            copyFileSync(self.backup("UPDATE InventoryItems SET Name = 'the good data'"), self.bak);
            return fileHash(self.bak);
        },
        walBytes: (): number => (existsSync(`${fileOf(live)}-wal`) ? readFileSync(`${fileOf(live)}-wal`).length : 0),
        event: (name: string): Line | undefined => lines.findLast((l) => l['event'] === name),
    };
    return self;
}
export type Site = ReturnType<typeof site>;
