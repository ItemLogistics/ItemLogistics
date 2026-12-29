// The software and the licences that can be on devices (#459, src/stock/software.ts and software-read.ts): added, changed and deleted with every
// refusal, the repeated check, where an entry stands on each day, what tells two of the same name apart, how many seats are in use, and what is left
// of a piece that is gone, here or by an older release.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { labelOf, sameLabel } from '../src/stock/software-label.ts';
import { listSoftware, namesOf, showsSoftware, softwareById, softwareState, usedSeats } from '../src/stock/software-read.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { licence, software, withSoftware, type Software } from './software-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';
import { textsOf } from './report-helpers.ts';

const GONE = 'This entry no longer exists.', INVALID = 'The request is not valid.', NO_DAY = 'This is not a valid date.', MEANWHILE = 'This entry was changed in the meantime. Open it again.', NO_ID = 'The request has no valid id.';
const between = (least: number, most: number): string => `Enter a whole number from ${least} to ${most}.`;
const entries = (name: string, body: (s: Software, t: TestContext) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = withSoftware(t);
    await body(s, t);
    s.sound();
});

entries('added: trimmed, a blank field is none, the limits themselves are allowed, and nobody is told', async (s) => {
    const key = '  -----BEGIN\r\nä= x\n-----END  ';
    await s.add('licence', licence({ name: ' Adobe CC ', version: '\t2026 ', seats: 10, key, endsOn: ' 2027-01-31', remindDays: 60, notes: ' by phone\nonly ' }));
    await s.add('software', software({ name: 'Debian', version: ' ', endsOn: '', notes: '\t', key: ' ' }));
    await s.add('licence', licence({ name: 'x'.repeat(100), version: 'y'.repeat(50), seats: 100_000, key: 'k'.repeat(4_000), endsOn: '2020-02-29', remindDays: 730, checkEvery: 999, checkUnit: 2, nextCheckOn: '2020-01-01', notes: 'n'.repeat(2_000) }));
    await s.add('licence', licence({ seats: 1, remindDays: 0, checkEvery: 1, checkUnit: 0 }));
    assert.deepEqual(s.stored(), [[1, 'Adobe CC', '2026', 10, '2027-01-31', 60, null, null, null, 'by phone\nonly'], [2, 'Debian', null, null, null, null, null, null, null, null],
        [3, 'x'.repeat(100), 'y'.repeat(50), 100_000, '2020-02-29', 730, 999, 2, '2020-01-01', 'n'.repeat(2_000)], [4, 'Adobe CC', null, 1, null, 0, 1, 0, '2026-12-16', null]]);
    assert.deepEqual([1, 2, 3, 4].map(s.key), ['-----BEGIN\r\nä= x\n-----END', null, 'k'.repeat(4_000), null]);
    assert.deepEqual(rows(s.file, 'SELECT DISTINCT CreatedAt, UpdatedAt, CheckedOn, CheckedBy, EndSeenFor FROM SoftwareEntries').map((r) => Object.values(r)), [[NOW_TEXT, NOW_TEXT, null, null, null]]);
    assert.deepEqual([s.logs(), s.messages()], [[], []]);
});

entries('what is missing or wrong is refused, when it is added and when it is changed; no refusal says anything of the key', async (s) => {
    const id = await s.add('licence', licence({ key: 'KEEP-1' })), system = await s.add('software', software());
    for (const [wrong, text] of [
        [{ name: null }, 'Name is required.'], [{ name: ' \t' }, 'Name is required.'], [{ name: 'x'.repeat(101) }, 'The name can have at most 100 characters.'], [{ name: 'a\u0007b' }, 'The name contains characters that cannot be printed.'],
        [{ version: 'x'.repeat(51) }, 'The version can have at most 50 characters.'], [{ version: '1\n2' }, 'The version contains characters that cannot be printed.'],
        [{ endsOn: '2026-02-30' }, NO_DAY], [{ endsOn: 'soon' }, NO_DAY], [{ endsOn: '2026-1-1' }, NO_DAY], [{ endsOn: '2026-01-01T00:00' }, NO_DAY], [{ checkEvery: 1, checkUnit: 0, nextCheckOn: '31.01.2027' }, NO_DAY],
        [{ remindDays: -1 }, between(0, 730)], [{ remindDays: 731 }, between(0, 730)], [{ checkEvery: 0, checkUnit: 0 }, between(1, 999)], [{ checkEvery: 1_000, checkUnit: 0 }, between(1, 999)],
        [{ checkEvery: 1 }, INVALID], [{ checkUnit: 1 }, INVALID], [{ checkEvery: 1, checkUnit: 3 }, INVALID], [{ checkEvery: 1, checkUnit: -1 }, INVALID],
        [{ notes: 'x'.repeat(2_001) }, 'The notes can have at most 2000 characters.'],
    ] as const) {
        await s.refused(() => s.add('licence', licence(wrong)), text);
        await s.refused(() => s.change(id, licence(wrong)), text);
        await s.refused(() => s.add('software', software({ name: 'Fedora', ...wrong })), text);
        await s.refused(() => s.change(system, software(wrong)), text);
    }
    for (const [wrong, text] of [
        [{ seats: null }, between(1, 100_000)], [{ seats: 0 }, between(1, 100_000)], [{ seats: -5 }, between(1, 100_000)], [{ seats: 100_001 }, between(1, 100_000)],
        [{ key: 'k'.repeat(4_001) }, 'The licence key can have at most 4000 characters.'], [{ key: 'M4RK\u001d3R' }, 'The licence key contains characters that cannot be printed.'],
    ] as const) {
        await s.refused(() => s.add('licence', licence(wrong)), text);
        await s.refused(() => s.change(id, licence(wrong)), text);
    }
    // Software has neither seats nor a key, and the kind is one of the two
    for (const wrong of [{ seats: 5 }, { key: 'AB' }]) {
        await s.refused(() => s.add('software', software(wrong)), INVALID);
        await s.refused(() => s.change(system, software(wrong)), INVALID);
    }
    for (const kind of [null, 'Licence', ''] as never[]) await s.refused(() => s.add(kind, licence()), INVALID);
    await s.refused(() => s.change(id, licence({ key: 'NEW' }), { removeKey: true }), INVALID);
    await s.refused(() => s.change(99, licence(), { updatedAt: 'x' }), GONE);
    await s.refused(() => s.remove(99), GONE);
    for (const requestId of [null, ' ', 'x'.repeat(101)]) {
        await s.refused(() => s.add('licence', licence(), requestId), NO_ID);
        await s.refused(() => s.change(id, licence(), { requestId }), NO_ID);
    }
    assert.deepEqual([s.stored().length, s.key(id)], [2, 'KEEP-1']);
});

entries('the label of software is there once, whatever its case and spaces and whichever field has the version; licences may have the same name', async (s) => {
    const first = await s.add('software', software()), other = await s.add('software', software({ version: '12' }));
    for (const same of [{}, { name: 'debian' }, { name: ' DEBIAN  ', version: ' 13' }, { name: 'Debian 13', version: null }, { name: 'Debian  13', version: '' }]) {
        await s.refused(() => s.add('software', software(same)), 'There is already an entry Debian 13.');
        await s.refused(() => s.change(other, software(same)), 'There is already an entry Debian 13.');
    }
    // Its own label is free, also written in another way; a licence is something else
    await s.change(first, software({ name: 'debian 13', version: null }));
    for (let i = 0; i < 2; i++) await s.add('licence', licence({ name: 'Debian', version: '13' }));
    await s.add('software', software({ name: 'Adobe CC', version: null }));
    assert.deepEqual(s.stored().map((r) => r.slice(1, 4)), [['debian 13', null, null], ['Debian', '12', null], ['Debian', '13', 5], ['Debian', '13', 5], ['Adobe CC', null, null]]);
    assert.deepEqual([labelOf('Debian', '13'), labelOf('Debian', null), sameLabel('ÄPP 1', 'äpp  1 '), sameLabel('App 1', 'App1')], ['Debian 13', 'Debian', true, false]);
});

entries('the same request again adds nothing and changes nothing, also after somebody else changed the entry; an id is good for one thing', async (s) => {
    const id = await s.add('licence', licence({ key: 'A' }), 'one');
    assert.equal(await s.add('licence', licence({ key: 'A' }), 'one'), id);
    const read = s.updatedAt(id), save = () => s.change(id, licence({ key: 'B', notes: 'mine' }), { requestId: 'two', updatedAt: read }, { now: NOW + 1_000 });
    assert.equal(await save(), id);
    await s.change(id, licence({ seats: 7 }), {}, { now: NOW + 2_000 });
    assert.equal(await save(), id, 'its answer was lost');
    assert.deepEqual([s.stored(), s.key(id)], [[[1, 'Adobe CC', null, 7, null, null, null, null, null, null]], 'B']);
    await s.refused(() => s.add('licence', licence(), 'two'), NO_ID);
    await s.refused(() => s.change(id, licence(), { requestId: 'one' }), NO_ID);
    const other = await s.add('licence', licence());
    await s.refused(() => s.change(other, licence(), { requestId: 'two' }), NO_ID);
    // What is kept of a request says nothing but the Id
    assert.deepEqual(rows(s.file, 'SELECT Result FROM ScanRequests ORDER BY Id').map((r) => String(r['Result'])),
        ['{"of":"software","answer":{"id":1}}', '{"of":"software change 1","answer":{"id":1}}', '{"of":"software change 1","answer":{"id":1}}', '{"of":"software","answer":{"id":2}}']);
});

entries('changed: every field but the key as it is sent, the key only when there is one; the same again writes nothing; every write moves UpdatedAt', async (s) => {
    const id = await s.add('licence', licence({ key: 'A-1' })), updated = (): unknown => rows(s.file, 'SELECT UpdatedAt FROM SoftwareEntries')[0]!['UpdatedAt'];
    const full = licence({ name: '=1+1', version: 'Nr; "x"', seats: 3, endsOn: '2027-01-31', remindDays: 14, checkEvery: 2, checkUnit: 1, nextCheckOn: '2027-01-15', notes: '<b>' });
    let at = NOW;
    /** Whether the change has written the entry. */
    const wrote = async (...[input, asked = {}]: [Parameters<Software['change']>[1], Parameters<Software['change']>[2]?]): Promise<boolean> => { const before = updated(); await s.change(id, input, asked, { now: at += 1_000 }); return updated() !== before; };
    assert.equal(await wrote(full), true);
    assert.deepEqual([s.stored(), s.key(id)], [[[1, '=1+1', 'Nr; "x"', 3, '2027-01-31', 14, 2, 1, '2027-01-15', '<b>']], 'A-1']);
    for (const same of [full, { ...full, name: ' =1+1 ', key: '' }, { ...full, key: ' A-1 ' }]) assert.equal(await wrote(same), false, 'nothing is different');
    assert.deepEqual([await wrote({ ...full, key: 'B-2' }), s.key(id)], [true, 'B-2']);
    assert.deepEqual([await wrote(full, { removeKey: true }), s.key(id)], [true, null]);
    assert.equal(await wrote(full, { removeKey: true }), false, 'there is none any more');
    for (const [field, value] of Object.entries({ name: 'a', version: null, seats: 4, endsOn: null, remindDays: null, nextCheckOn: '2027-01-16', notes: null })) assert.equal(await wrote({ ...full, [field]: value }), true, field);
    // As the window read it: anything else is refused, also none
    const old = s.updatedAt(id);
    await wrote(licence({ notes: 'other' }));
    for (const read of [old, null, '']) await s.refused(() => s.change(id, licence(), { updatedAt: read }), MEANWHILE);
    assert.equal(s.stored()[0]!.at(-1), 'other');
});

entries('the repeated check: from the day typed, else counted from today where the site is; without an interval there is none, and what was checked stays', async (s) => {
    const next = async (more: object, kept: object = {}): Promise<unknown> => { const id = await s.add('licence', licence({ ...kept })); await s.change(id, licence(more)); return s.stored().at(-1)!.slice(6, 9); };
    assert.deepEqual(await next({ checkEvery: 1, checkUnit: 0 }), [1, 0, '2026-12-16']);
    assert.deepEqual(await next({ checkEvery: 1, checkUnit: 1 }), [1, 1, '2027-01-15']);
    assert.deepEqual(await next({ checkEvery: 1, checkUnit: 2, nextCheckOn: ' ' }), [1, 2, '2027-12-15']);
    assert.deepEqual(await next({ checkEvery: 1, checkUnit: 1, nextCheckOn: '2020-01-01' }), [1, 1, '2020-01-01'], 'one that is over is what somebody missed');
    assert.deepEqual(await next({ nextCheckOn: '2027-01-01' }, { checkEvery: 1, checkUnit: 1 }), [null, null, null]);
    setting(s.file, 'general.timezone', 'Pacific/Auckland');
    assert.deepEqual(await next({ checkEvery: 1, checkUnit: 0 }), [1, 0, '2026-12-17']);
    const id = await s.add('software', software({ checkEvery: 1, checkUnit: 1 }));
    sql(s.file, "UPDATE SoftwareEntries SET CheckedOn = '2026-12-01', CheckedBy = 'kim' WHERE Id = ?", id);
    await s.change(id, software());
    assert.deepEqual(Object.values(rows(s.file, 'SELECT CheckEvery, NextCheckOn, CheckedOn, CheckedBy FROM SoftwareEntries WHERE Id = ?', id)[0]!), [null, null, '2026-12-01', 'kim']);
});

test('where an entry stands: the end is its last good day, and it says so from 30 days before, or as many as it has itself', () => {
    const on = (endsOn: string | null, day: string, remindDays: number | null = null): string => softwareState({ endsOn, remindDays }, day);
    assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map((day) => on('2026-12-31', day)), ['current', 'soon', 'soon', 'expired']);
    assert.deepEqual(['2026-12-30', '2026-12-31', '2027-01-01'].map((day) => on('2026-12-31', day, 0)), ['current', 'soon', 'expired']);
    assert.deepEqual(['2024-12-30', '2024-12-31'].map((day) => on('2026-12-31', day, 730)), ['current', 'soon']);
    // Over 29 February
    assert.deepEqual([on('2028-03-01', '2028-01-30'), on('2028-03-01', '2028-01-31')], ['current', 'soon']);
    assert.equal(on(null, '2099-01-01'), 'current');
});

/** A drill with three numbered pieces, the last of them removed. */
function devices(s: Software): { readonly drill: number; readonly units: readonly [number, number, number] } {
    const drill = s.drill('Drill', 4), units = [s.unitOf(drill, 'A'), s.unitOf(drill, 'B'), s.unitOf(drill, 'C', { RetiredAt: '2026-12-01 08:00:00' })] as const;
    return { drill, units };
}

entries('seats in use: a piece that is there counts, one that is removed, of a consumable or gone does not; fewer than that are refused', async (s) => {
    const { drill, units: [a, b, gone] } = devices(s), id = await s.add('licence', licence({ seats: 3 })), other = await s.add('licence', licence({ name: 'Free' }));
    const glue = s.consumable('Glue', 5), used = (one = id): number => s.read((db) => usedSeats(db, one));
    s.put(id, a, b, gone, s.unitOf(glue, 'G'), 999);
    assert.deepEqual([used(), used(other), s.read((db) => [softwareById(db, id)!.used, listSoftware(db).map((e) => e.used)])], [2, 0, [2, [2, 0]]]);
    await s.refused(() => s.change(id, licence({ seats: 1 })), 'Adobe CC has 2 seats in use. Fewer are not possible.');
    await s.refused(() => s.remove(id), 'Adobe CC is still on 2 devices. Take it off there first.');
    assert.equal(await s.change(id, licence({ seats: 2 })), id);
    // With more in use than it has, everything else can be changed, and some of what is missing be added
    s.put(id, s.unitOf(drill, 'D'), s.unitOf(drill, 'E'));
    for (const seats of [2, 3]) await s.change(id, licence({ seats, key: `K-${seats}`, endsOn: '2027-01-31', notes: `${seats}` }));
    await s.refused(() => s.change(id, licence({ seats: 2 })), 'Adobe CC has 4 seats in use. Fewer are not possible.');
    assert.deepEqual([used(), s.key(id)], [4, 'K-3']);
    sql(s.file, 'DELETE FROM DeviceSoftware WHERE UnitId <> ? AND UnitId <> ?', a, gone);
    await s.refused(() => s.remove(id), 'Adobe CC is still on 1 device. Take it off there first.');
    sql(s.file, 'UPDATE SoftwareEntries SET Seats = 2 WHERE Id = ?', id);
    await s.refused(() => s.change(id, licence({ seats: 0 })), between(1, 100_000));
    await s.change(id, licence({ seats: 1 }));
    // Off the last piece it goes, with its key and what is left of it on the removed one
    sql(s.file, 'DELETE FROM DeviceSoftware WHERE UnitId = ?', a);
    await s.remove(id);
    assert.deepEqual([s.stored().map(([one]) => one), s.links()], [[other], []]);
    assert.equal(await s.add('licence', licence()), other + 1, 'no later entry gets its Id');
});

entries('what an older release leaves behind counts nowhere, and goes with the next write; what is on a removed piece stays', async (s) => {
    const { drill, units: [a, b, gone] } = devices(s), id = await s.add('licence', licence({ seats: 1 }));
    const writes: (() => Promise<unknown>)[] = [() => s.add('software', software()), () => s.change(id, licence({ notes: String(s.links().length) })), async () => s.remove(await s.add('licence', licence({ name: 'Other' })))];
    s.put(id, a, gone);
    for (const write of writes) {
        // As that release does it: it deletes a piece or an entry and knows nothing of the row
        s.put(id, 777);
        s.put(888, b);
        assert.equal(s.read((db) => usedSeats(db, id)), 1);
        await write();
        assert.deepEqual(s.links(), [[id, a], [id, gone]]);
    }
    // That release brings the removed piece back: it has its licence again, and one seat too many is in use
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = NULL WHERE Id = ?', gone);
    assert.equal(s.read((db) => usedSeats(db, id)), 2);
    // An item deleted here takes along what is on its pieces
    await s.book((c) => deleteItem(c, drill));
    assert.deepEqual([s.links(), s.read((db) => usedSeats(db, id))], [[], 0]);
});

entries('read: the earliest end first and none last; two of the same name are told apart by the end, else by the number', async (s) => {
    for (const [name, version, endsOn] of [['SLA', null, null], ['Adobe', null, '2027-03-31'], ['adobe ', null, '2026-03-31'], ['Office', '365', '2027-06-30'], ['Office 365', null, '2027-06-30'], ['Backup', null, null], ['Backup', null, '2030-01-01'], ['Twice', null, null], ['Twice', null, null]] as const)
        await s.add('licence', licence({ name, version, endsOn }));
    await s.add('software', software({ name: 'Debian', version: '13' }));
    await s.add('licence', licence({ name: 'Debian', version: '13' }));
    await s.add('software', software({ name: 'Adobe', version: null, endsOn: '2028-01-01' }));
    const list = s.read(listSoftware), names = (lang: string): string[] => { const found = namesOf(textsOf(lang), list); return list.map(({ id }) => found.get(id)!); };
    assert.deepEqual(names('en'), ['adobe (End Mar 31, 2026)', 'Adobe (End Mar 31, 2027)', 'Office 365 (End Jun 30, 2027 · no. 4)', 'Office 365 (End Jun 30, 2027 · no. 5)', 'Adobe (End Jan 1, 2028)', 'Backup (End Jan 1, 2030)',
        'Backup (No end)', 'Debian 13 (no. 10)', 'Debian 13 (No end · no. 11)', 'SLA', 'Twice (No end · no. 8)', 'Twice (No end · no. 9)']);
    assert.equal(names('de')[0], 'adobe (Ende 31. März 2026)');
    for (const entry of list) assert.deepEqual(s.read((db) => softwareById(db, entry.id)), entry, 'one alone is told apart like in the list');
    assert.ok(!JSON.stringify(list).includes('icenceKey'));
    assert.equal(s.read((db) => softwareById(db, 99)), null);
});

entries('whether anything of it is shown: while the module is on and there is an entry', async (s) => {
    const shown = (): boolean => s.read(showsSoftware);
    assert.equal(shown(), false);
    await s.add('software', software());
    assert.equal(shown(), true);
    setting(s.file, 'module.software.enabled', 'false');
    assert.equal(shown(), false);
});
