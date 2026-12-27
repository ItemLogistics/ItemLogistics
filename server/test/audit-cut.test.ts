// The end of the keep time of the audit history (src/audit/cut.ts, #236): the oldest entries go, with an entry that says so, and the
// check of the history finds no fault. What was changed by hand stays, and so does everything while no time is set.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { append, headOf, link, SHORTENED, type Addition } from '../src/audit/chain.ts';
import { cutHistory, cutOldest, PAUSE_MS, STEP } from '../src/audit/cut.ts';
import { recordEvent } from '../src/audit/events.ts';
import { HeadKeeper } from '../src/audit/head-note.ts';
import { lookForUpdate } from '../src/audit/updated.ts';
import { SERVER } from '../src/audit/who.ts';
import { readNote } from '../src/db/audit-head-file.ts';
import { efDate } from '../src/db/db.ts';
import { historyEntries, NO_FILTER } from '../src/modules/audit/read.ts';
import { openParts } from '../src/start-parts.ts';
import { accessTo, execute, failing, onlySqlite, openDb, type At } from './any-db.ts';
import { actions, check, inOne, lines, recording, said, sound, SWITCH, tamper } from './audit-restore-helpers.ts';
import { until } from './notify-helpers.ts';
import { change, site, value, type Line } from './restore-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { ALEX, rows } from './stock-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const NOW = Date.parse('2026-12-15T12:00:00Z'), KEEP = 'module.audit.keep';
/** Older than a year, and younger */
const OLD = '2025-06-01T00:00:00Z', YOUNG = '2026-06-01T00:00:00Z';
const item = (id: number): Addition => ({ action: 'Updated', entityType: 'InventoryItem', entityId: id, data: { name: 'Drill', rows: [] } });
const set = (file: At, key: string, to: string): void => change(file, `INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('${key}', '${to}', 'x')
    ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`);

/** A site whose history has an entry at each of these times, kept for a year. */
function aged(t: TestContext, times: readonly string[], keep = '1') {
    const s = site(t), log: Line[] = [], access = accessTo(s.live, '1.0');
    set(s.live, SWITCH, 'true');
    set(s.live, KEEP, keep);
    inOne(s.live, (db) => times.forEach((at, i) => append(db, ALEX, new Date(at), [item(i + 1)])));
    return {
        ...s, log, access,
        cut: (now = NOW, ended?: () => boolean): Promise<void> => cutHistory(access, (level, msg, fields = {}) => void log.push({ level, msg, ...fields }), () => now, ended),
        ids: (): number[] => lines(s.live).map(({ id }) => id),
        cuts: () => rows(s.live, 'SELECT * FROM AuditCuts ORDER BY Id'),
    };
}
const many = (count: number, at: string): string[] => Array.from({ length: count }, () => at);
const events = (log: readonly Line[]) => log.map(({ level, event, entries, last, fault, faultAt }) => [level, event, entries ?? fault, last ?? faultAt]);

test('12,001 old entries go in three steps, each with its entry; the check finds no fault and how many are gone', async (t) => {
    const s = aged(t, [...many(12_000, OLD), '2025-12-15T11:59:59.999Z', '2025-12-15T12:00:00Z', YOUNG]);
    const [first] = lines(s.live), last = lines(s.live)[12_000]!;
    await s.cut();
    const left = lines(s.live), said = left.slice(2).map(({ data }) => data as typeof data & { cut: object });
    assert.deepEqual(left.map(({ id, action, origin, user, type, about }) => [id, action, origin, user, type, about]), [
        [12_002, 'Updated', 'page', 'alex', 'InventoryItem', 12_002], [12_003, 'Updated', 'page', 'alex', 'InventoryItem', 12_003],
        ...[12_004, 12_005, 12_006].map((id) => [id, SHORTENED, 'server', null, 'Server', null]),
    ]);
    assert.deepEqual(said.map(({ cut }) => cut).at(-1), { startHash: first!.hash, lastId: 12_001, lastHash: last.hash, entries: 2_001 });
    assert.deepEqual(said.map(({ values }) => values), [
        ...many(2, '').map(() => ({ entries: STEP, from: '2025-06-01 00:00:00', to: '2025-06-01 00:00:00' })),
        { entries: 2_001, from: '2025-06-01 00:00:00', to: '2025-12-15 11:59:59.999' },
    ]);
    assert.deepEqual(s.cuts().map(({ EntryId, StartHash, LastId, Entries, At }) => [EntryId, StartHash, LastId, Entries, At]),
        [[12_004, 5_000, 5_000], [12_005, 10_000, 5_000], [12_006, 12_001, 2_001]].map(([by, to, count]) => [by, first!.hash, to, count, '2026-12-15 12:00:00']));
    assert.equal(value(s.live, 'SELECT count(*) FROM AuditValues'), 5);
    await sound(s.live, 5);
    assert.deepEqual((await check(s.live)).shortened, { entries: 12_001, at: '2026-12-15 12:00:00' });
    assert.deepEqual(events(s.log), [['info', 'audit-cut', 12_001, 12_001]]);
    // Nothing more to do
    await s.cut();
    assert.deepEqual([s.ids().length, s.log.length], [5, 1]);
});

test('stopped between two steps, the history has no fault, and the next day goes on', async (t) => {
    const s = aged(t, [...many(STEP + 2, OLD), YOUNG]);
    let asked = 0;
    await s.cut(NOW, () => ++asked > 1);
    assert.deepEqual([s.ids()[0], s.cuts().length], [STEP + 1, 1]);
    await sound(s.live, 4);
    await s.cut();
    assert.deepEqual([s.ids()[0], s.cuts().length], [STEP + 3, 2]);
    await sound(s.live, 3);
});

test('what is left of a large transaction stays one row of the report, after a step and before an entry that was changed', async (t) => {
    const large = (count: number) => {
        const s = aged(t, []);
        inOne(s.live, (db) => append(db, ALEX, new Date(OLD), Array.from({ length: count }, (_, i) => item(i + 1))));
        return s;
    };
    const shown = async (s: ReturnType<typeof aged>) => (await s.access.readPaged((db) => historyEntries(db, NO_FILTER))).rows.map(({ entry, entries }) => [entry.action, entries]);
    const s = large(STEP + 1_000);
    let asked = 0;
    await s.cut(NOW, () => ++asked > 1);
    assert.equal(s.ids()[0], STEP + 1);
    assert.deepEqual(await shown(s), [[SHORTENED, null], ['Updated', 1_000]]);
    const stopped = large(300);
    tamper(stopped.live, "UPDATE AuditEntries SET Username = 'x' WHERE Id = 101");
    await stopped.cut();
    assert.equal(stopped.ids()[0], 101);
    assert.deepEqual(await shown(stopped), [[SHORTENED, null], ['Updated', 200]]);
});

test('after each step comes a pause as long as the step, in which bookings go on', async (t) => {
    const s = aged(t, many(2 * STEP + 1, OLD)), steps: { from: number; to: number }[] = [];
    const watched = { ...s.access, write: (async (who, body) => {
        const from = performance.now(), result = await s.access.write(who, body);
        steps.push({ from, to: performance.now() });
        return result;
    }) as typeof s.access.write };
    let cutting = true;
    const cut = cutHistory(watched, () => {}, () => NOW).then(() => { cutting = false; });
    await until(() => steps.length === 1);
    // Made in the first pause: before the step after it
    await s.access.write(ALEX, (db) => { append(db, ALEX, new Date(YOUNG), [item(9)]); });
    assert.deepEqual([steps.length, cutting, s.cuts().length], [1, true, 1]);
    await cut;
    assert.equal(steps.length, 3);
    // A timer may be a moment early
    for (const [i, { from }] of steps.slice(1).entries()) assert.ok(from - steps[i]!.to >= Math.max(PAUSE_MS, steps[i]!.to - steps[i]!.from) * 0.9, JSON.stringify(steps));
    assert.deepEqual(actions(lines(s.live)), [SHORTENED, 'Updated', SHORTENED, SHORTENED]);
});

test('a step is made whole or not at all', async (t) => {
    const s = aged(t, [OLD, OLD, YOUNG]), before = lines(s.live);
    const going = failing(s.live, 'BEFORE DELETE', 'AuditEntries', 'stop', 'OLD."Id" = 2');
    await s.cut();
    assert.deepEqual([lines(s.live), s.cuts(), events(s.log)], [before, [], [['warn', 'audit-cut', undefined, undefined]]]);
    going();
    await s.cut();
    assert.deepEqual(s.ids(), [3, 4]);
});

test('nothing goes without a time, with one that is no option, and while the module is off', async (t) => {
    const s = aged(t, many(3, '2001-01-01T00:00:00Z'), 'forever');
    for (const keep of ['forever', '0', '', '-1', '4', '1 ', 'x']) {
        set(s.live, KEEP, keep);
        await s.cut();
        assert.equal(inOne(s.live, (db) => cutOldest(db, new Date(NOW))), null, keep);
    }
    change(s.live, `UPDATE AppSettings SET Value = NULL WHERE Key = '${KEEP}'`);
    await s.cut();
    set(s.live, KEEP, '1');
    for (const state of ['false', null]) {
        if (state === null) change(s.live, `UPDATE AppSettings SET Value = NULL WHERE Key = '${SWITCH}'`);
        else set(s.live, SWITCH, state);
        await s.cut();
        assert.equal(inOne(s.live, (db) => cutOldest(db, new Date(NOW))), null);
    }
    assert.deepEqual([s.ids(), s.log], [[1, 2, 3], []]);
    set(s.live, SWITCH, 'true');
    await s.cut();
    assert.deepEqual(s.ids(), [4]);
});

test('each time of the setting: the entries of so many years stay', async (t) => {
    const at = (years: number, days: number): string => new Date(Date.UTC(2026 - years, 11, 15 + days, 12)).toISOString();
    for (const years of [1, 2, 3, 5, 10]) {
        const s = aged(t, [at(years, -1), at(years, 1)], String(years));
        await s.cut();
        assert.deepEqual(s.ids(), [2, 3], String(years));
    }
});

test('it stops at the first younger entry: a clock that was set back deletes no more and leaves no hole', async (t) => {
    const s = aged(t, [OLD, YOUNG, OLD, OLD, YOUNG]);
    await s.cut();
    assert.deepEqual(s.ids(), [2, 3, 4, 5, 6]);
    // The clock of the server itself is behind
    await s.cut(Date.parse(OLD));
    assert.deepEqual([s.ids().length, s.cuts().length], [5, 1]);
    await sound(s.live, 5);
    await s.cut(Date.parse('2027-06-01T00:00:01Z'));
    assert.deepEqual(s.ids(), [6, 7]);
    await sound(s.live, 2);
});

test('an entry that a restore took over goes with its place, whatever its time', async (t) => {
    const s = aged(t, [OLD, YOUNG]);
    const takeOver = (at: string): void => inOne(s.live, (db) => {
        link(db, headOf(db), [efDate(new Date(at)), 3, 1, 'alex', 'page', null, null, 'Updated', 'InventoryItem', 5], '{"rows":[]}', `9:${'a'.repeat(64)}`);
    });
    takeOver('2020-01-01T00:00:00Z');
    await s.cut();
    assert.deepEqual(s.ids(), [2, 3, 4]);
    await s.cut(Date.parse('2027-06-02T00:00:00Z'));
    assert.deepEqual(s.ids(), [4, 5]);
    await sound(s.live, 2);
});

test('an entry that was changed by hand stays with all behind it, so the check still finds it', async (t) => {
    const cases: [string, number[], string, number][] = [
        ["UPDATE AuditEntries SET Username = 'sam' WHERE Id = 3", [3, 4, 5], 'changed', 3],
        // A time that was set back, so that an entry looks old enough to go
        [`UPDATE AuditEntries SET At = '2001-01-01 00:00:00' WHERE Id = 4`, [4, 5], 'changed', 4],
        // One that was set to a later time, so that the entry looks too young to go
        ["UPDATE AuditEntries SET At = '2026-12-01 00:00:00' WHERE Id = 1", [1, 2, 3, 4], 'changed', 1],
        ["UPDATE AuditEntries SET At = '2026-12-01 00:00:00' WHERE Id = 2", [2, 3, 4, 5], 'changed', 2],
        ["UPDATE AuditEntries SET At = '' WHERE Id = 1", [1, 2, 3, 4], 'changed', 1],
        ["UPDATE AuditValues SET Data = '{}' WHERE EntryId = 2", [2, 3, 4, 5], 'values-changed', 2],
        ['DELETE FROM AuditValues WHERE EntryId = 2', [2, 3, 4, 5], 'values-missing', 2],
        ['DELETE FROM AuditValues WHERE EntryId = 2; DELETE FROM AuditEntries WHERE Id = 2', [3, 4, 5], 'missing', 3],
        ['DELETE FROM AuditValues WHERE EntryId = 1; DELETE FROM AuditEntries WHERE Id = 1', [2, 3, 4], 'missing', 2],
        ["DELETE FROM AuditValues WHERE EntryId = 1; DELETE FROM AuditEntries WHERE Id = 1; INSERT INTO AuditCuts (EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (4, 'x', 1, 'x', 1, 'x')",
            [2, 3, 4], 'cut', 2],
    ];
    for (const [sql, left, kind, at] of cases) {
        const s = aged(t, [OLD, OLD, OLD, YOUNG]);
        tamper(s.live, sql);
        for (let day = 0; day < 2; day++) await s.cut();
        assert.deepEqual([s.ids(), (await check(s.live)).fault], [left, { id: at, kind }], sql);
        // Each day the log says so again
        assert.deepEqual(events(s.log).filter(([level]) => level === 'warn'), many(2, '').map(() => ['warn', 'audit-cut', kind, at]), sql);
    }
    // Values without an entry are a fault that does not go either
    const s = aged(t, [OLD, OLD, YOUNG]);
    await s.cut();
    tamper(s.live, "INSERT INTO AuditValues (EntryId, Data) VALUES (1, '{}')");
    await s.cut(Date.parse('2027-06-02T00:00:00Z'));
    assert.deepEqual([s.ids(), (await check(s.live)).fault], [[4, 5], { id: 1, kind: 'values-changed' }]);
});

test('the entries of a deleted client, whose values are gone, go like all others', async (t) => {
    const s = await recording(t), log: Line[] = [];
    await s.forget(await s.client('Ann'));
    await s.rename(s.screws, 'A');
    const count = lines(s.live).length;
    assert.ok((await check(s.live)).erased > 0);
    set(s.live, KEEP, '1');
    await cutHistory(accessTo(s.live), (level, msg, fields = {}) => void log.push({ level, msg, ...fields }), () => Date.now() + 366 * 24 * 3_600_000);
    assert.deepEqual(events(log), [['info', 'audit-cut', count, count]]);
    await sound(s.live, 1);
});

test('the version of the server is still known when the entries that named it are gone', async (t) => {
    const s = aged(t, []), start = (version: string): Promise<void> => lookForUpdate(s.access, version, () => assert.fail('a warning'));
    await s.access.write(ALEX, (db) => recordEvent(db, { action: 'Login' }));
    await start('1.0');
    const year = 366 * 24 * 3_600_000;
    for (let i = 1; i <= 2; i++) {
        await s.cut(Date.now() + i * year);
        await start('1.0');
        assert.deepEqual(actions(lines(s.live)), [SHORTENED]);
    }
    await start('2.0');
    const { values } = lines(s.live).at(-1)!.data;
    assert.deepEqual([values!['version'], values!['before'], values!['added']], ['2.0', '1.0', []]);
    // A history that never knew it
    const none = aged(t, [OLD]);
    await none.cut();
    await lookForUpdate(none.access, '1.0', () => assert.fail('a warning'));
    assert.deepEqual([actions(lines(none.live)), lines(none.live).at(-1)!.data.values!['before']], [[SHORTENED, 'ServerUpdated'], null]);
});

test('a backup from before the cut is restored: the history of this server stays, with its cut and its keep time', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const s = aged(t, [OLD, OLD, YOUNG]), early = s.backup();
    await s.cut();
    const before = lines(s.live);
    for (const [here, there] of [['2', '1'], [null, '1'], ['3', null]] as const) {
        change(s.live, `DELETE FROM AppSettings WHERE Key = '${KEEP}'`);
        if (here !== null) set(s.live, KEEP, here);
        const file = s.again(early);
        change(file, there === null ? `DELETE FROM AppSettings WHERE Key = '${KEEP}'` : `UPDATE AppSettings SET Value = '${there}' WHERE Key = '${KEEP}'`);
        assert.equal(await s.restore(file), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        assert.equal(said(s.live)!['history'], 'current');
        assert.deepEqual(lines(s.live).slice(0, before.length), before);
        assert.equal(value(s.live, `SELECT Value FROM AppSettings WHERE Key = '${KEEP}'`), here);
    }
    assert.deepEqual([(await check(s.live)).shortened?.entries, s.cuts().length], [2, 1]);
    await sound(s.live, before.length + 3);
});

test('the start compares the note of the last entry first, then deletes; a noted entry that goes is no gap', async (t) => {
    const s = aged(t, many(3, '2010-01-01T00:00:00Z')), log: unknown[] = [];
    await new HeadKeeper(s.access, '1.0', () => {}).keep();
    assert.equal(readNote(s.live, s.folder)?.id, 3);
    tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId = 3; DELETE FROM AuditEntries WHERE Id = 3');
    const parts = openParts({ db: s.live, dataDir: s.folder, version: '1.0', env: {}, texts: repositoryTexts(), log: (_, __, { event } = {}) => void log.push(event),
        cleanUp: { firstMs: 1, everyMs: 3_600_000 }, notify: { second: 3_600_000, outbound: 'loopback' } });
    t.after(parts.stop);
    parts.begin();
    await until(() => log.includes('audit-cut'));
    assert.deepEqual(actions(lines(s.live)), ['HistoryGap', 'ServerUpdated', SHORTENED]);
    assert.ok(log.indexOf('audit-gap') < log.indexOf('audit-cut'));
    await sound(s.live, 3);
    // All noted entries go at once, after a long time without a start
    const quiet = aged(t, many(3, OLD)), keeper = new HeadKeeper(quiet.access, '1.0', () => assert.fail('a warning'));
    await keeper.keep();
    await quiet.cut();
    await keeper.keep();
    assert.deepEqual([actions(lines(quiet.live)), readNote(quiet.live, quiet.folder)?.id], [[SHORTENED], 4]);
});

test('once a day it goes on, until the server stops', async (t) => {
    const s = aged(t, [OLD]);
    t.mock.timers.enable({ apis: ['setInterval'] });
    const parts = openParts({ db: s.live, dataDir: s.folder, version: '1.0', env: {}, texts: repositoryTexts(), log: () => {},
        cleanUp: { firstMs: 1, everyMs: 3_600_000 }, notify: { second: 3_600_000, outbound: 'loopback' } });
    t.after(parts.stop);
    parts.begin();
    await until(() => s.cuts().length === 1);
    /** The oldest ones look as if they had been written long ago. */
    const age = (): void => {
        tamper(s.live, 'DELETE FROM AuditCuts; DELETE FROM AuditValues; DELETE FROM AuditEntries');
        inOne(s.live, (db) => { append(db, SERVER, new Date('2010-01-01'), [item(1)]); });
    };
    age();
    t.mock.timers.tick(23 * 3_600_000);
    assert.equal(s.cuts().length, 0);
    t.mock.timers.tick(3_600_000);
    await until(() => s.cuts().length === 1);
    age();
    parts.stop();
    t.mock.timers.tick(48 * 3_600_000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(s.cuts().length, 0);
});

test('two servers at the same time, and a database that is busy', async (t) => {
    const s = aged(t, [...many(STEP + 5, OLD), YOUNG]);
    await Promise.all([s.cut(), s.cut()]);
    assert.deepEqual([s.ids()[0], s.cuts().map((cut) => cut['Entries'])], [STEP + 6, [STEP, 5]]);
    await sound(s.live, 3);
    const busy = aged(t, [OLD]), db = openDb(busy.live);
    execute(db, 'BEGIN IMMEDIATE');
    t.after(() => db.close());
    const impatient = { ...busy.access, write: ((who, body) => busy.access.write(who, body, { deadlineMs: 50 })) as typeof busy.access.write };
    await cutHistory(impatient, (level, msg, fields = {}) => void busy.log.push({ level, msg, ...fields }), () => NOW);
    assert.deepEqual([busy.ids(), busy.log.map(({ level, event }) => [level, event])], [[1], [['warn', 'audit-cut']]]);
});

test('an admin chooses the time on the screen of the module, which is an entry itself', async (t) => {
    const s = settingsApp(t), page = async (lang: string): Promise<string> => (await s.ask('?tab=modules&section=audit', { lang })).text();
    const radios = (html: string) => [...html.matchAll(/name="keep" id="audit-keep-(\w+)" value="\1"( checked)? \/>\s*<label class="form-check-label" for="audit-keep-\1">([^<]*)</g)].map((m) => [m[1], m[3], m[2] !== undefined]);
    const en = await page('en'), de = await page('de');
    assert.deepEqual(radios(en), [['forever', 'Forever', true], ['1', '1 year', false], ['2', '2 years', false], ['3', '3 years', false], ['5', '5 years', false], ['10', '10 years', false]]);
    assert.deepEqual(radios(de).map(([, label]) => label), ['Unbegrenzt', '1 Jahr', '2 Jahre', '3 Jahre', '5 Jahre', '10 Jahre']);
    assert.ok(en.includes('Older entries are deleted once a day. This cannot be undone.') && de.includes('Einträge aufbewahren'));

    const save = async (keep: string, roles = 'Admin'): Promise<string | null> => (await s.ask('?handler=SaveModule', { form: { key: 'audit', keep }, roles })).headers.get('location');
    const now = (): unknown => rows(s.file, 'SELECT Value FROM AppSettings WHERE Key = ?', KEEP)[0]?.['Value'];
    for (const wrong of ['4', '0', '', '1 year']) assert.match(decodeURIComponent((await save(wrong))!), /error='Keep entries': choose one of the options/);
    await save('1', 'Manager');
    assert.equal(now(), undefined);
    assert.match(decodeURIComponent((await save('5'))!), /success=Settings saved/);
    await save('2');
    assert.equal(now(), '2');
    assert.deepEqual(radios(await page('en')).filter(([, , on]) => on), [['2', '2 years', true]]);
    const told = lines(s.file).filter(({ type }) => type === 'AppSetting').map(({ action, user, data }) => [action, user, data.name, (data.rows as { old?: object; new?: object }[])[0]]);
    assert.deepEqual(told.map(([action, user, name]) => [action, user, name]), [['Created', 'alex', KEEP], ['Updated', 'alex', KEEP]]);
    assert.ok(JSON.stringify(told[1]).includes('{"Value":"5"}') && JSON.stringify(told[1]).includes('{"Value":"2"}'));
});
