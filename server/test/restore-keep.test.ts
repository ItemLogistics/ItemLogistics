// What a restore keeps so that the audit history (#236) goes on about the same things (src/restore/keep.ts): the numbers given out,
// and the settings of this server. Their other tests are in restore-run and restore-https.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OWN_TABLE } from '../src/audit/things.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { setValue } from '../src/lib/settings.ts';
import { fileOf } from './any-db.ts';
import { lines, OTHER_SERVER, recording } from './audit-restore-helpers.ts';
import { change, damageTable, site, value } from './restore-helpers.ts';
import { ALEX, rows, sql } from './stock-helpers.ts';

test('a new item, client, account, tag and location after a restore get new numbers', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    const add = async (n: number): Promise<number[]> => [s.consumable(`I${n}`, 1), await s.client(`C${n}`), await s.account(`a${n}`),
        ...['Tags', 'Locations'].map((table) => { sql(s.live, `INSERT INTO ${table} (Name) VALUES (?)`, `N${n}`); return Number(value(fileOf(s.live), `SELECT max(Id) FROM ${table}`)); })];
    const given = await add(1);
    assert.equal(await s.restore(upload), null);
    assert.equal(value(fileOf(s.live), 'SELECT count(*) FROM Clients'), 0);
    assert.deepEqual(await add(2), given.map((id) => id + 1));
});

test('every counter of a thing goes on, and one that cannot be right does not stay', async (t) => {
    const s = await recording(t), upload = s.backup(), tables = [...OWN_TABLE.values()];
    const counters = (): Record<string, unknown> => Object.fromEntries(rows(s.live, 'SELECT name, seq FROM sqlite_sequence').map((r) => [String(r['name']), r['seq']]));
    const set = (file: string, seq: (i: number) => number): void => change(file, tables.map((table, i) =>
        `DELETE FROM sqlite_sequence WHERE name = '${table}'; INSERT INTO sqlite_sequence (name, seq) VALUES ('${table}', ${seq(i)})`).join(';'));
    set(fileOf(s.live), (i) => 1000 + i);
    assert.equal(await s.restore(s.again(upload)), null);
    const kept = counters();
    assert.deepEqual(tables.map((table) => kept[table]), tables.map((_, i) => 1000 + i));

    // A file with counters near the end of the numbers. Afterwards the rows and the history say what was given out
    const right = s.backup(), item = s.consumable('Later', 1);
    await s.rename(item, 'Later still');
    set(right, () => Number.MAX_SAFE_INTEGER - 1);
    assert.equal(await s.restore(s.again(right)), null);
    assert.equal(await s.restore(upload), null);
    assert.ok(tables.every((table) => Number(counters()[table] ?? 0) <= 1100), JSON.stringify(counters()));
    assert.equal(s.consumable('Next', 1), item + 1);

    // Counters that cannot even be read: those of the other tables go on after their rows
    await s.consume();
    const beyond = s.backup();
    change(beyond, "UPDATE sqlite_sequence SET seq = 9223372036854775000 WHERE name <> 'AuditEntries'");
    assert.equal(await s.restore(beyond), null);
    assert.deepEqual(rows(s.live, 'SELECT name FROM sqlite_sequence WHERE seq > 1100'), []);
    assert.deepEqual([counters()['StockMovements'], value(fileOf(s.live), 'SELECT max(Id) FROM StockMovements')], [1, 1]);
    assert.equal(s.consumable('Last', 1), item + 2);
});

test('the settings of this server stay the same things of its history, also one that is newer than the backup', async (t) => {
    const s = await recording(t), upload = s.backup();
    const set = (key: string, to: string): Promise<void> => dbAccess(s.live, '1.0').write(ALEX, (db) => setValue(db, key, to));
    const about = (): unknown[] => lines(s.live).filter(({ type }) => type === 'AppSetting').slice(1).map(({ about: id, action }) => [id, action]);
    await set('https.port', '8443');
    const id = Number(value(fileOf(s.live), "SELECT Id FROM AppSettings WHERE Key = 'https.port'"));
    for (const file of [s.backup(), upload]) {
        assert.equal(await s.restore(file), null);
        assert.equal(value(fileOf(s.live), "SELECT Id FROM AppSettings WHERE Key = 'https.port' AND Value = '8443'"), id);
    }
    await set('https.port', '9443');
    assert.deepEqual(about(), [[id, 'Created'], [id, 'Updated']]);
    // In other data the number is that of another setting
    const foreign = s.backup(`${OTHER_SERVER}; DELETE FROM AppSettings WHERE Key LIKE 'https.%'; INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (${id}, 'general.timezone', 'UTC', 'x')`);
    assert.equal(await s.restore(foreign), null);
    assert.equal(value(fileOf(s.live), `SELECT group_concat(Key || ' ' || Value || ' ' || (Id = ${id}), ', ' ORDER BY Key) FROM AppSettings WHERE Key LIKE 'https.%' OR Id = ${id}`), 'general.timezone UTC 1, https.port 9443 0');
});

test('the keep time of a backup never counts, also when that of this server cannot be read or written', async (t) => {
    const KEEP = 'module.audit.keep', TIME = `SELECT Value FROM AppSettings WHERE Key = '${KEEP}'`;
    const put = (key: string, to: string, id = 'NULL'): string => `INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (${id}, '${key}', '${to}', 'x');`;
    const warned = (s: { lines: { msg: string; [field: string]: unknown }[] }): string[] => s.lines.splice(0).filter((l) => l['event'] === 'restore-keep').map(({ msg }) => /take over (.*) from the/.exec(msg)![1]!);
    // The settings in use are in the damaged part of the file
    for (const [here, left, lost] of [['', null, []], [put(KEEP, '5'), 'forever', ['how long the audit history is kept']]] as const) {
        const damaged = site(t);
        change(fileOf(damaged.live), here + put('https.port', '8443'));
        const upload = damaged.backup(`DELETE FROM AppSettings WHERE Key = '${KEEP}'; ${put(KEEP, '1')}`);
        damageTable(fileOf(damaged.live), 'AppSettings');
        assert.equal(await damaged.restore(upload), null);
        assert.equal(value(fileOf(damaged.live), TIME), left);
        assert.deepEqual(warned(damaged), [...lost, 'the settings of this server']);
    }
    // A file with an index of its own that lets no new setting in: what fails for the others does not bring its time back
    const s = site(t);
    change(fileOf(s.live), put('https.port', '8443', '50'));
    const made = `${put('x.taken', 'x', '50')} ${put('x.last', 'x', '160')} CREATE UNIQUE INDEX Own ON AppSettings (UpdatedAt IS NULL) WHERE Id > 100;`;
    assert.equal(await s.restore(s.backup(`DELETE FROM AppSettings WHERE Key = 'https.port'; ${put(KEEP, '1')} ${made}`)), null);
    assert.equal(value(fileOf(s.live), TIME), null);
    assert.deepEqual(warned(s), ['the settings of this server']);
    // Also when it is the time of this server that does not get in: all entries stay
    const own = site(t);
    change(fileOf(own.live), put(KEEP, '5', '50'));
    assert.equal(await own.restore(own.backup(`DELETE FROM AppSettings WHERE Key = '${KEEP}'; ${made}`)), null);
    assert.equal(value(fileOf(own.live), TIME), null);
    assert.deepEqual(warned(own), ['how long the audit history is kept']);
});
