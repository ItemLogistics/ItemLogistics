// A site and its backups for the tests of a restore (restore-*.test.ts, settings-database.test.ts): the data in use in WAL
// mode with one item, "Screws", backups of it with changes, and the children, which a test can stop at a known point.
import assert from 'node:assert/strict';
import { spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { SpaceProbe } from '../src/db/backup.ts';
import { runner, spawnServer, type Spawn } from '../src/restore/children.ts';
import { restoreInto, type Limits, type Outcome } from '../src/restore/run.ts';
import { consume } from '../src/stock/consume.ts';
import { fileHash, NO_SEARCH } from './db-helpers.ts';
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

/** One value of the file. */
export function value(file: string, sql: string): unknown {
    const db = new DatabaseSync(file, { timeout: 5_000 });
    try {
        return Object.values(db.prepare(sql).get() ?? {})[0] ?? null;
    } finally {
        db.close();
    }
}
/** Statements on a file, foreign keys off. */
export function change(file: string, sql: string): void {
    const db = open(file);
    try {
        db.exec(sql);
    } finally {
        db.close();
    }
}
/** Makes a file one of the last release before the migrator: without its tables, so that it is brought up to date from there. */
export const BEFORE_MIGRATOR = `${NO_SEARCH} DROP TABLE SchemaMigrations; DROP TABLE Sessions; DROP TABLE NodeState; DROP TABLE NotificationDeliveries;
    DROP TABLE Notifications; DROP TABLE LookupCache; DROP TABLE CheckRecords; DROP TABLE CheckPlaces; DROP INDEX IF EXISTS IX_ActivityLogs_Timestamp;
    DROP INDEX IX_CheckoutRecords_InstalledInUnitId; DROP INDEX IX_CheckoutRecords_InstalledInClientMachineId;
    ALTER TABLE CheckoutRecords DROP COLUMN InstalledInUnitId; ALTER TABLE CheckoutRecords DROP COLUMN InstalledInClientMachineId;
    ALTER TABLE CheckoutRecords DROP COLUMN ComesBack; ALTER TABLE CheckoutRecords DROP COLUMN InstalledForClientId; DROP TABLE ClientMachines;
    DROP INDEX IX_CheckoutRecords_UnitId; DROP INDEX IX_CheckoutRecords_UnitId_Open; ALTER TABLE CheckoutRecords DROP COLUMN UnitId; DROP TABLE ItemUnits;
    DROP TABLE AuditCuts; DROP TABLE AuditValues; DROP TABLE AuditEntries;
    ALTER TABLE Users DROP COLUMN AccentColor;
    DROP INDEX IX_Locations_ParentId; ALTER TABLE Locations DROP COLUMN ParentId;`;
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
    const live = s.file, folder = dirname(live), work = join(folder, 'work');
    const screws = s.consumable('Screws', PLENTY);
    const lines: Line[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push({ level, msg, ...fields });
    mkdirSync(work);
    const self = {
        ...s, live, folder, screws, lines, log,
        bak: `${live}.bak`,
        backup: (sql?: string): string => backupOf(live, sql),
        /** The same file once more, as a restore changes it */
        again(file: string): string {
            const own = join(work, randomUUID());
            mkdirSync(own);
            copyFileSync(file, join(own, 'upload.db'));
            return join(own, 'upload.db');
        },
        restore: (upload: string, { limits, statfs, ...children }: RestoreOptions = {}): Promise<Outcome> => restoreInto(live, upload, {
            log, run: runner(log, testSpawn(children)), ...(limits === undefined ? {} : { limits }), ...(statfs === undefined ? {} : { statfs }),
        }),
        consume: (access = s.access) => s.book((c) => void consume(c, { itemId: screws, quantity: 1, notes: null, jobNumber: null, clientId: null, usedBy: null }), { access }),
        quantity: (file = live): number => Number(value(file, `SELECT Quantity FROM InventoryItems WHERE Id = ${screws}`)),
        /** The files of the safety copy that are there */
        copies: (): string[] => readdirSync(folder).filter((n) => n.includes('.bak')).sort(),
        /** An earlier .bak that must stay as it is */
        oldBak(): string {
            change(self.backup(), 'SELECT 1');
            copyFileSync(self.backup("UPDATE InventoryItems SET Name = 'the good data'"), self.bak);
            return fileHash(self.bak);
        },
        walBytes: (): number => (existsSync(`${live}-wal`) ? readFileSync(`${live}-wal`).length : 0),
        event: (name: string): Line | undefined => lines.findLast((l) => l['event'] === name),
    };
    return self;
}
export type Site = ReturnType<typeof site>;
