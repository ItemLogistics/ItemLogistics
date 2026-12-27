// The AppSettings helpers (src/lib/settings.ts) on a database of this release.
import assert from 'node:assert/strict';
import test from 'node:test';
import { all, run, type Db } from '../src/db/db.ts';
import { deleteSetting, setSwitch, setting, settingsTogether, setValue, switchOn } from '../src/lib/settings.ts';
import { onPrepare, openDb, POSTGRES, testPlace } from './any-db.ts';

function current(t: { after(fn: () => void): void }): Db {
    const db = openDb(testPlace(t));
    t.after(() => db.close());
    return db;
}

const rows = (db: Db, key: string): Record<string, unknown>[] =>
    all(db, 'SELECT Key, Value, UpdatedAt FROM AppSettings WHERE Key = ? ORDER BY Id', key).map((r) => ({ ...r }));

test('switchOn: on unless the value is exactly "false"; setting tells a missing row from a NULL value', (t) => {
    const db = current(t);
    const key = 'lookup.openlibrary.enabled';
    assert.equal(setting(db, key), undefined);
    assert.equal(switchOn(db, key), true, 'no row');
    run(db, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, NULL, ?)', key, '2026-01-01 00:00:00');
    assert.equal(setting(db, key), null);
    assert.equal(switchOn(db, key), true, 'a NULL value');
    for (const [value, on] of [['false', false], ['true', true], ['False', true], ['', true], [' false', true]] as const) {
        run(db, 'UPDATE AppSettings SET Value = ? WHERE Key = ?', value, key);
        assert.equal(switchOn(db, key), on, JSON.stringify(value));
    }
});

test('setSwitch: adds the row, then changes Value and UpdatedAt of the same row, in EF\'s date text', (t) => {
    const db = current(t);
    const key = 'lookup.pubchem.enabled';
    setValue(db, 'general.timezone', 'Europe/Berlin', new Date('2026-05-01T00:00:00.000Z'));
    setSwitch(db, key, false, new Date('2026-05-06T07:08:09.120Z'));
    assert.deepEqual(rows(db, key), [{ Key: key, Value: 'false', UpdatedAt: '2026-05-06 07:08:09.12' }]);
    assert.equal(switchOn(db, key), false);
    const [{ Id: id }] = all(db, 'SELECT Id FROM AppSettings WHERE Key = ?', key) as [{ Id: unknown }];
    setSwitch(db, key, true, new Date('2026-05-07T00:00:00.000Z'));
    assert.deepEqual(rows(db, key), [{ Key: key, Value: 'true', UpdatedAt: '2026-05-07 00:00:00' }], 'whole seconds without a fraction');
    assert.deepEqual(all(db, 'SELECT Id FROM AppSettings WHERE Key = ?', key).map((r) => r['Id']), [id], 'the same row');
    assert.equal(switchOn(db, key), true);
    setSwitch(db, key, true, new Date('2026-05-08T01:02:03.500Z'));
    assert.deepEqual(rows(db, key), [{ Key: key, Value: 'true', UpdatedAt: '2026-05-08 01:02:03.5' }]);
    // Other rows untouched
    assert.deepEqual(rows(db, 'general.timezone'), [{ Key: 'general.timezone', Value: 'Europe/Berlin', UpdatedAt: '2026-05-01 00:00:00' }]);
});

test('setValue: a change of a row takes no number, so the next new row gets the next one', (t) => {
    const db = current(t);
    const id = (key: string): number => Number(all(db, 'SELECT Id FROM AppSettings WHERE Key = ?', key)[0]!['Id']);
    setValue(db, 'first', 'a');
    for (const value of ['b', null, 'c']) setValue(db, 'first', value);
    setValue(db, 'second', 'a');
    assert.equal(id('second'), id('first') + 1);
});

test('setValue with null keeps the row with a NULL value; deleteSetting takes the row away', (t) => {
    const db = current(t);
    const key = 'general.timezone';
    setValue(db, 'public.view.enabled', 'true');
    setValue(db, key, null, new Date('2026-05-06T07:08:09.120Z'));
    assert.deepEqual(rows(db, key), [{ Key: key, Value: null, UpdatedAt: '2026-05-06 07:08:09.12' }], 'a new row');
    setValue(db, key, 'Europe/Berlin', new Date('2026-05-07T00:00:00.000Z'));
    setValue(db, key, null, new Date('2026-05-08T00:00:00.000Z'));
    assert.deepEqual(rows(db, key), [{ Key: key, Value: null, UpdatedAt: '2026-05-08 00:00:00' }]);
    assert.equal(setting(db, key), null);
    deleteSetting(db, key);
    assert.equal(setting(db, key), undefined);
    deleteSetting(db, key); // nothing there: nothing happens
    assert.equal(rows(db, 'public.view.enabled').length, 1);
});

test('settingsTogether: the same answers with one statement on PostgreSQL, and what the connection writes counts at once', (t) => {
    const db = current(t);
    for (const [key, value] of [['a', 'one'], ['b', null], ['c', '']] as const) setValue(db, key, value);
    const read = (): unknown[] => ['a', 'b', 'c', 'none'].map((key) => setting(db, key)), apart = read();
    assert.deepEqual(apart, ['one', null, '', undefined]);
    let statements = 0;
    const end = onPrepare(() => void statements++);
    try {
        settingsTogether(db);
        assert.deepEqual([read(), read()], [apart, apart]);
    } finally { end(); }
    assert.equal(statements, POSTGRES ? 1 : 8);
    settingsTogether(db);
    read();
    setValue(db, 'a', 'two');
    assert.equal(setting(db, 'a'), 'two');
    settingsTogether(db);
    read();
    deleteSetting(db, 'a');
    assert.equal(setting(db, 'a'), undefined);
    // Another reading on the same connection begins anew
    settingsTogether(db);
    read();
    run(db, "UPDATE AppSettings SET Value = 'three' WHERE Key = 'c'");
    settingsTogether(db);
    assert.equal(setting(db, 'c'), 'three');
});
