// What a restore keeps so that the audit history (#236) goes on about the same things (src/restore/keep.ts): the numbers given out,
// and the settings of this server. Their other tests are in restore-run and restore-https.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OWN_TABLE } from '../src/audit/things.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { setValue } from '../src/lib/settings.ts';
import { lines, OTHER_SERVER, recording } from './audit-restore-helpers.ts';
import { change, value } from './restore-helpers.ts';
import { ALEX, rows, sql } from './stock-helpers.ts';

test('a new item, client, account, tag and location after a restore get new numbers', async (t) => {
    const s = await recording(t);
    const upload = s.backup();
    const add = async (n: number): Promise<number[]> => [s.consumable(`I${n}`, 1), await s.client(`C${n}`), await s.account(`a${n}`),
        ...['Tags', 'Locations'].map((table) => { sql(s.live, `INSERT INTO ${table} (Name) VALUES (?)`, `N${n}`); return Number(value(s.live, `SELECT max(Id) FROM ${table}`)); })];
    const given = await add(1);
    assert.equal(await s.restore(upload), null);
    assert.equal(value(s.live, 'SELECT count(*) FROM Clients'), 0);
    assert.deepEqual(await add(2), given.map((id) => id + 1));
});

test('every counter of a thing goes on, and one that cannot be right does not stay', async (t) => {
    const s = await recording(t), upload = s.backup(), tables = [...OWN_TABLE.values()];
    const counters = (): Record<string, unknown> => Object.fromEntries(rows(s.live, 'SELECT name, seq FROM sqlite_sequence').map((r) => [String(r['name']), r['seq']]));
    const set = (file: string, seq: (i: number) => number): void => change(file, tables.map((table, i) =>
        `DELETE FROM sqlite_sequence WHERE name = '${table}'; INSERT INTO sqlite_sequence (name, seq) VALUES ('${table}', ${seq(i)})`).join(';'));
    set(s.live, (i) => 1000 + i);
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
});

test('the settings of this server stay the same things of its history, also one that is newer than the backup', async (t) => {
    const s = await recording(t), upload = s.backup();
    const set = (key: string, to: string): Promise<void> => dbAccess(s.live, '1.0').write(ALEX, (db) => setValue(db, key, to));
    const about = (): unknown[] => lines(s.live).filter(({ type }) => type === 'AppSetting').slice(1).map(({ about: id, action }) => [id, action]);
    await set('https.port', '8443');
    const id = Number(value(s.live, "SELECT Id FROM AppSettings WHERE Key = 'https.port'"));
    for (const file of [s.backup(), upload]) {
        assert.equal(await s.restore(file), null);
        assert.equal(value(s.live, "SELECT Id FROM AppSettings WHERE Key = 'https.port' AND Value = '8443'"), id);
    }
    await set('https.port', '9443');
    assert.deepEqual(about(), [[id, 'Created'], [id, 'Updated']]);
    // In other data the number is that of another setting
    const foreign = s.backup(`${OTHER_SERVER}; DELETE FROM AppSettings WHERE Key LIKE 'https.%'; INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (${id}, 'general.timezone', 'UTC', 'x')`);
    assert.equal(await s.restore(foreign), null);
    assert.equal(value(s.live, `SELECT group_concat(Key || ' ' || Value || ' ' || (Id = ${id}), ', ' ORDER BY Key) FROM AppSettings WHERE Key LIKE 'https.%' OR Id = ${id}`), 'general.timezone UTC 1, https.port 9443 0');
});
