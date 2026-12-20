// m0005_no_usage_id (#65 step 7a): the install id of the removed usage message is deleted and counted, the flag
// usage.prompt.resolved is kept when it is 'true', written as 'true' where it is missing, and set to 'true' (same id,
// new UpdatedAt) where it has another value (so a release with the question does not ask after a keep-data
// rollback), and nothing else changes; at a start, at a restore, on a new database and on one of a
// release from before the migrator. A migrator of step 6 finds the result newer and leaves it alone.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { digest, historyDb, tempFolder, type Digest } from './db-helpers.ts';

/** The migrator of a release of step 6: every migration before m0005. */
const STEP6: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === 'm0005_no_usage_id'));
/** The migrations up to m0005, without any that came later (m0006 drops tables, which "nothing else changed" would see). */
const UPTO5: readonly Migration[] = MIGRATIONS.slice(0, STEP6.length + 1);
/** What a migrator of step 6 finds newer: m0005 and every migration after it, exactly. */
function newerThanStep6(lines: Line[]): void {
    const unknown = lines.find((l) => l.event === 'newer')?.unknown;
    assert.equal(unknown, MIGRATIONS.slice(STEP6.length).map((m) => m.id).join(','));
    assert.equal(String(unknown).split(',')[0], 'm0005_no_usage_id');
}
type Line = Record<string, unknown>;

const SETTINGS = [
    ['general.timezone', 'Europe/Berlin'],
    ['usage.installid', '0123456789abcdef0123456789abcdef'],
    ['usage.prompt.resolved', 'true'],
    ['privacy.updates', 'false'],
] as const;

function migrateIn(file: string, mode: Mode = 'start', migrations?: readonly Migration[]): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => {
        lines.push({ level, event, ...fields });
    };
    return { code: migrate(file, { mode, log, ...(migrations ? { migrations } : {}) }), lines };
}

function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}

function addSettings(file: string, settings: readonly (readonly [string, string])[]): void {
    withDb(file, (db) => {
        for (const [key, value] of settings) {
            db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')").run(key, value);
        }
    });
}

const settingsOf = (file: string): string[] =>
    withDb(file, (db) => db.prepare('SELECT Id, Key, Value, UpdatedAt FROM AppSettings ORDER BY Id').all()
        .map((r) => `${r.Id} ${r.Key} ${r.Value} ${r.UpdatedAt}`));
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const appliedOf = (file: string): string[] =>
    withDb(file, (db) => db.prepare('SELECT Id FROM SchemaMigrations ORDER BY Id').all().map((r) => String(r.Id)));

/** A database a release of step 6 left (m0001 to m0004), with the seed rows and the given settings. */
function stepSixDb(t: { after(fn: () => void): void }, settings: readonly (readonly [string, string])[] = SETTINGS): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', STEP6).code, 0);
    addSettings(file, settings);
    return file;
}

/** Every table but AppSettings as before, the same sequences, and AppSettings as before without the install id. */
function onlyTheIdIsGone(before: { digest: Digest; settings: string[] }, file: string): void {
    const after = digestOf(file);
    const { AppSettings: _was, ...othersBefore } = before.digest.tables;
    const { AppSettings: _is, ...othersAfter } = after.tables;
    assert.deepEqual(othersAfter, othersBefore);
    assert.deepEqual(after.sequences, before.digest.sequences);
    assert.equal(after.schema, before.digest.schema);
    assert.deepEqual(settingsOf(file), before.settings.filter((s) => !s.includes(' usage.installid ')));
}

test('m0005 changes no table or index: the head shape is the one of step 6', () => {
    assert.deepEqual(headSchema(UPTO5), headSchema(STEP6));
    assert.equal(UPTO5.at(-1)?.id, 'm0005_no_usage_id');
});

test('at a start: usage.installid deleted and counted, usage.prompt.resolved and every other row kept', (t) => {
    const file = stepSixDb(t);
    const before = { digest: digestOf(file), settings: settingsOf(file) };
    assert.equal(before.settings.filter((s) => s.includes(' usage.')).length, 2);
    const result = migrateIn(file, 'start', UPTO5);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(result.lines.filter((l) => l.event === 'usage-id-removed'), [{ level: 'info', event: 'usage-id-removed', rows: 1 }]);
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    assert.ok(appliedOf(file).includes('m0005_no_usage_id'));
    onlyTheIdIsGone(before, file);
    assert.deepEqual(settingsOf(file).filter((s) => s.includes(' usage.')).map((s) => s.split(' ').slice(1, 3).join(' ')),
        ['usage.prompt.resolved true']);
    // The value is in no line of the log
    assert.ok(!JSON.stringify(result.lines).includes('0123456789abcdef'));
    // A second start has nothing to do
    assert.equal(migrateIn(file, 'start', UPTO5).lines.at(-1)?.event, 'up-to-date');
});

test('without an install id: nothing deleted, no line, every row kept', (t) => {
    const file = stepSixDb(t, SETTINGS.filter(([key]) => key !== 'usage.installid'));
    const before = { digest: digestOf(file), settings: settingsOf(file) };
    const result = migrateIn(file, 'start', UPTO5);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(!result.lines.some((l) => l.event === 'usage-id-removed'));
    assert.deepEqual(digestOf(file), before.digest);
    assert.deepEqual(settingsOf(file), before.settings);
});

test('a backup of step 6 restored: the copy loses the install id', (t) => {
    const file = stepSixDb(t);
    const result = migrateIn(file, 'restore');
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'usage-id-removed' && l.rows === 1));
    assert.deepEqual(settingsOf(file).filter((s) => s.includes(' usage.')).map((s) => s.split(' ')[1]), ['usage.prompt.resolved']);
});

test('a database of a release before the migrator: the install id goes with the first migration', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    addSettings(file, SETTINGS);
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'usage-id-removed' && l.rows === 1));
    assert.deepEqual(settingsOf(file).filter((s) => s.includes(' usage.')).map((s) => s.split(' ')[1]), ['usage.prompt.resolved']);
});

/** The usage rows as "key value", in the order of their ids. */
const usageOf = (file: string): string[] =>
    settingsOf(file).filter((s) => s.includes(' usage.')).map((s) => s.split(' ').slice(1, 3).join(' '));

test('a new database gets the flag: a release with the question does not ask after a keep-data rollback', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(!result.lines.some((l) => l.event === 'usage-id-removed'));
    assert.deepEqual(usageOf(file), ['usage.prompt.resolved true']);
    // The time in .NET's round-trip format, as m0001 writes its flags
    const updatedAt = settingsOf(file).find((s) => s.includes(' usage.prompt.resolved '))?.split(' ')[3];
    assert.match(String(updatedAt), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/);
    // The step-6 migrator of the release before starts on it and leaves the flag
    const back = migrateIn(file, 'start', STEP6);
    assert.equal(back.code, 0, JSON.stringify(back.lines.at(-1)));
    newerThanStep6(back.lines);
    assert.deepEqual(usageOf(file), ['usage.prompt.resolved true']);
});

test('a question never answered: the flag is added and counted, every other row kept', (t) => {
    const file = stepSixDb(t, SETTINGS.filter(([key]) => !key.startsWith('usage.')));
    const before = { digest: digestOf(file), settings: settingsOf(file) };
    const result = migrateIn(file, 'start', UPTO5);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    const after = digestOf(file);
    const { AppSettings: _was, ...othersBefore } = before.digest.tables;
    const { AppSettings: _is, ...othersAfter } = after.tables;
    assert.deepEqual(othersAfter, othersBefore);
    assert.equal(after.schema, before.digest.schema);
    assert.deepEqual(settingsOf(file).slice(0, -1), before.settings);
    assert.deepEqual(usageOf(file), ['usage.prompt.resolved true']);
    assert.equal(Number(after.sequences.AppSettings), Number(before.digest.sequences.AppSettings ?? 0) + 1);
});

test('a flag with another value becomes true with a new UpdatedAt; the row and its id stay', (t) => {
    const file = stepSixDb(t, [['usage.prompt.resolved', 'false']]);
    const id = settingsOf(file).find((s) => s.includes(' usage.prompt.resolved '))?.split(' ')[0];
    const from = Date.now();
    const result = migrateIn(file);
    const to = Date.now();
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(settingsOf(file).filter((s) => s.includes(' usage.')).map((s) => s.split(' ').slice(0, 3).join(' ')),
        [`${id} usage.prompt.resolved true`]);
    // The time of the run in the round-trip format, not the one the row had ('2026-01-01 00:00:00')
    const updatedAt = String(settingsOf(file).find((s) => s.includes(' usage.prompt.resolved '))?.split(' ')[3]);
    assert.match(updatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/);
    const at = Date.parse(updatedAt);
    assert.ok(at >= from - 1 && at <= to + 1, `${updatedAt} is not the time of the run`);
});

test('a migrator of step 6 finds the result newer: it starts and changes nothing', (t) => {
    const file = stepSixDb(t);
    assert.equal(migrateIn(file).code, 0);
    const before = { digest: digestOf(file), settings: settingsOf(file) };
    const start = migrateIn(file, 'start', STEP6);
    assert.equal(start.code, 0, JSON.stringify(start.lines.at(-1)));
    newerThanStep6(start.lines);
    assert.deepEqual(digestOf(file), before.digest);
    assert.deepEqual(settingsOf(file), before.settings);
});
