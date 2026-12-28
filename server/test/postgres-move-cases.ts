// For the tests of `database move` (#50): the frozen database of 1.0.0 with the tables of this release as a server leaves it in its data folder, the command as a process, and
// what both sides hold, so that it can be compared.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { checkHistoryNow } from '../src/audit/check.ts';
import { saveNote } from '../src/db/audit-head-file.ts';
import { migrate } from '../src/db/migrator.ts';
import { MOVE_KEYS } from '../src/db/moved.ts';
import { Postgres, type PostgresDb } from '../src/db/postgres/client.ts';
import { move, type MoveOptions } from '../src/db/postgres/move.ts';
import { MAIN, tempFolder } from './db-helpers.ts';
import { frozenDb } from './db-next-cases.ts';
import { factsOfFile } from './postgres-facts.ts';
import { placeOf } from './postgres-helpers.ts';
import { everythingIn } from './postgres-migrate-cases.ts';

export type Fields = Record<string, unknown>;

/** A data folder with the frozen database in WAL mode, and what is changed in it first. */
export function dataFolder(t: TestContext, change = ''): { readonly data: string; readonly file: string } {
    const data = tempFolder(t), file = join(data, 'inventory.db'), made = join(tempFolder(t), 'inventory.db');
    // Brought up to date elsewhere, so that the folder has no backup of that
    frozenDb(made);
    assert.equal(migrate(made, { mode: 'start', log: () => {} }), 0);
    copyFileSync(made, file);
    onFile(file, (db) => db.exec(`PRAGMA journal_mode = WAL; ${change}`));
    return { data, file };
}
export function onFile<T>(file: string, work: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false, defensive: false });
    try { return work(db); } finally { db.close(); }
}

/** The end of the history in the frozen file, noted as a server does. later: as many entries further on, which the file does not have. */
export function noteOf(file: string, later = 0): void {
    const row = onFile(file, (db) => db.prepare('SELECT Id, Hash, At FROM AuditEntries ORDER BY Id DESC LIMIT 1').get())!;
    const startHash = onFile(file, (db) => db.prepare('SELECT StartHash FROM AuditCuts ORDER BY LastId DESC LIMIT 1').get())?.['StartHash'];
    saveNote(file, { startHash: typeof startHash === 'string' ? startHash : null, id: Number(row['Id']) + later, hash: String(row['Hash']), at: String(row['At']) });
}

const isMark = (line: string): boolean => [...MOVE_KEYS].some((key) => line.includes(`"${key}"`));
const rowsIn = (lines: readonly string[]): string[] => lines.filter((line) => line.startsWith('row ') && !line.startsWith('row Search') && !isMark(line)).sort();
/** Every row but those of the search, which the app makes again, and the marks. */
export const rowsOf = (file: string): string[] => rowsIn(onFile(file, factsOfFile));
export const rowsAt = (address: string): string[] => rowsIn(everythingIn(address));
/** The last number of each table, without those that gave out none. */
export const numbersIn = (file: string): Map<string, number> => onFile(file, (db) => new Map(db.prepare('SELECT name, seq FROM sqlite_sequence WHERE seq > 0').all().map((row) => [String(row['name']), Number(row['seq'])])));

export interface Moved { readonly code: number; readonly reason: string; readonly events: readonly string[]; readonly all: (event: string) => Fields[]; readonly said: (event: string) => Fields | undefined }
/** change: what a test does to the connection before the move gets it. */
export function moveIt(address: string, from: string, options: Partial<MoveOptions> = {}, change: (db: PostgresDb) => void = () => {}): Moved {
    const server = new Postgres(placeOf(address), null), lines: [string, Fields][] = [];
    const open: Postgres['open'] = (asked) => { const db = server.open(asked); change(db); return db; };
    try {
        const code = move({ place: server.place, open } as unknown as Postgres, { check: checkHistoryNow, ...options, from, log: (_level, event, fields = {}) => void lines.push([event, fields]) });
        const all = (event: string): Fields[] => lines.filter(([name]) => name === event).map(([, fields]) => fields);
        return { code, events: lines.map(([event]) => event), reason: String(all('refused')[0]?.['reason']), all, said: (event) => all(event)[0] };
    } finally {
        server.close();
    }
}

export const SECRET = 'a-hidden-word';
/** `node main.ts <args>` with the address and a password, which must not come out again. */
export const command = (args: readonly string[], env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string; events: unknown[] }> => new Promise((done) => {
    execFile(process.execPath, [MAIN, ...args], { env: { PATH: process.env['PATH'] ?? '', ITEMLOGISTICS_DATABASE_PASSWORD: SECRET, ...env } }, (error, out, err) => {
        assert.ok(!(out + err + args.join(' ')).includes(SECRET), 'the password');
        done({ code: error === null ? 0 : Number(error.code), out, err, events: args[0] === 'database' ? out.split('\n').filter(Boolean).map((line) => (JSON.parse(line) as Fields)['event']) : [] });
    });
});
