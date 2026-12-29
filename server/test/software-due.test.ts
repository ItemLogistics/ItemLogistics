// What software and licences there is something to do about (#459, src/stock/software-due.ts), day by day and in the zone of the site, and what is done
// about it: a check marked as done, a new end (software.ts), no more reminder. Each of them happens once, whoever asks for it a second time.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { today, zoneOfDb } from '../src/lib/zone.ts';
import { quietSoftware, softwareDue } from '../src/stock/software-due.ts';
import { namesOf, softwareById } from '../src/stock/software-read.ts';
import { textsOf } from './report-helpers.ts';
import { licence, software, withSoftware, type Software } from './software-helpers.ts';
import { ALEX, rows, sql } from './stock-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';

const GONE = 'This entry no longer exists.', INVALID = 'The request is not valid.', NO_DAY = 'This is not a valid date.', MEANWHILE = 'This entry was changed in the meantime. Open it again.';
const HOUR = 3_600_000, DAY = 24 * HOUR;
const entries = (name: string, body: (s: Software, t: TestContext) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = withSoftware(t);
    await body(s, t);
    s.sound();
});
const due = (s: Software, day: string, isOn = true): string[] => s.access.read((db) => softwareDue(db, day, isOn))
    .map((r) => `${r.id} ${r.why} ${r.date} ${r.isPast ? 'past' : 'soon'}`);
/** When it was checked last and by whom, the next check, the end, the one there is no reminder for, and the seats. */
const state = (s: Software, id: number): unknown[] => {
    const r = rows(s.file, 'SELECT CheckedOn, CheckedBy, NextCheckOn, EndsOn, EndSeenFor, Seats FROM SoftwareEntries WHERE Id = ?', id)[0]!;
    return Object.values(r).map((v) => (typeof v === 'bigint' ? Number(v) : v));
};
/** Runs it and says whether anything of the entries was written. */
async function writes(s: Software, booking: () => Promise<unknown>): Promise<boolean> {
    const all = (): string => JSON.stringify(['SoftwareEntries', 'DeviceSoftware'].map((table) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`))), before = all();
    await booking();
    return all() !== before;
}

entries('an end: from so many days before it as the entry says, past from the day after', async (s) => {
    await s.add('licence', licence({ endsOn: '2027-03-31' }));
    for (const [day, rows] of [['2027-02-28', []], ['2027-03-01', ['1 end 2027-03-31 soon']], ['2027-03-31', ['1 end 2027-03-31 soon']], ['2027-04-01', ['1 end 2027-03-31 past']], ['2030-01-01', ['1 end 2027-03-31 past']]] as const)
        assert.deepEqual(due(s, day), rows, day);
    await s.change(1, licence({ endsOn: '2027-03-31', remindDays: 0 }));
    assert.deepEqual([due(s, '2027-03-30'), due(s, '2027-03-31'), due(s, '2027-04-01')], [[], ['1 end 2027-03-31 soon'], ['1 end 2027-03-31 past']], 'on the last day');
    await s.change(1, licence({ endsOn: '2028-02-29', remindDays: 366 }));
    assert.deepEqual([due(s, '2027-02-27'), due(s, '2027-02-28')], [[], ['1 end 2028-02-29 soon']]);
});

entries('a check: on its day and after it, but not before', async (s) => {
    await s.add('licence', licence({ checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02' }));
    assert.deepEqual([due(s, '2027-01-01'), due(s, '2027-01-02'), due(s, '2027-01-03')], [[], ['1 check 2027-01-02 soon'], ['1 check 2027-01-02 past']]);
});

entries('the order, both reasons of one entry, software on no device, a removed device, and the module off', async (s) => {
    const day = '2027-01-10', drill = s.computer('PC', 2), [a, b] = [s.unitOf(drill, 'A'), s.unitOf(drill, 'B')];
    await s.add('licence', licence({ name: 'b', endsOn: '2027-01-10', checkEvery: 1, checkUnit: 0, nextCheckOn: '2027-01-10' }));
    await s.add('licence', licence({ name: 'B', endsOn: '2027-01-10', seats: 2 }));
    await s.add('software', software({ endsOn: '2027-01-09' }));
    await s.add('licence', licence({ name: 'b', version: '2', endsOn: '2020-01-01' }));
    await s.add('licence', licence({ name: 'later', endsOn: '2027-12-31' }));
    await s.add('licence', licence({ name: 'none' }));
    const others = ['4 end 2020-01-01 past', '2 end 2027-01-10 soon', '1 end 2027-01-10 soon', '1 check 2027-01-10 soon'];
    assert.deepEqual(due(s, day), others, 'of the same day by name, capitals first; the end before the check');
    s.put(3, a, b);
    s.put(2, a, b);
    assert.deepEqual(due(s, day), [others[0], '3 end 2027-01-09 past', ...others.slice(1)]);
    const found = s.access.read((db) => softwareDue(db, day, true)).filter((r) => r.id === 3 || r.id === 2);
    assert.deepEqual(found, [
        { id: 3, name: 'Debian', version: '13', seats: null, endsOn: '2027-01-09', why: 'end', date: '2027-01-09', isPast: true, isLicence: false, devices: 2, apart: null },
        { id: 2, name: 'B', version: null, seats: 2, endsOn: '2027-01-10', why: 'end', date: '2027-01-10', isPast: false, isLicence: true, devices: 2, apart: 'id' }], 'neither a key nor notes');
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2027-01-01 08:00:00' WHERE Id IN (?, ?)", a, b);
    assert.deepEqual(due(s, day), others, 'software only on removed devices');
    assert.deepEqual(due(s, day, false), []);
});

test('while the module is off, or nothing is due, no more is asked of the database than has to be', async (t) => {
    const s = withSoftware(t), asked: string[] = [];
    await s.add('licence', licence({ endsOn: '2027-12-31' }));
    s.access.read((db) => {
        const watched = new Proxy(db, { get: (of, name) => (name === 'prepare' ? (text: string) => { asked.push(text); return of.prepare(text); } : Reflect.get(of, name) as unknown) });
        assert.deepEqual([softwareDue(watched, '2027-01-01', false), asked.length], [[], 0]);
        assert.deepEqual([softwareDue(watched, '2027-01-01', true), asked.length], [[], 1]);
    });
    assert.doesNotMatch(asked.join(), /LicenceKey|Notes|\*/);
});

entries('two of one name are told apart, also when only one of them is due', async (s) => {
    await s.add('licence', licence({ endsOn: '2027-01-14' }));
    await s.add('licence', licence({ endsOn: '2029-01-14' }));
    const named = s.access.read((db) => [...namesOf(textsOf('en'), softwareDue(db, '2027-01-01', true)).values()]);
    assert.deepEqual(named, ['Adobe CC (End Jan 14, 2027)']);
});

entries('checked: the interval counts from today and not from the day that was missed, and only once', async (s) => {
    const id = await s.add('licence', licence({ checkEvery: 30, checkUnit: 0, nextCheckOn: '2026-12-01' }));
    assert.equal(await writes(s, () => s.checked(id, '2026-11-01')), false, 'a page from before the last check');
    assert.equal(await writes(s, () => s.checked(id, null)), false);
    const before = s.updatedAt(id);
    await s.checked(id, '2026-12-01', { now: NOW + 1_000 });
    assert.deepEqual(state(s, id).slice(0, 3), ['2026-12-15', 'alex', '2027-01-14']);
    assert.notEqual(s.updatedAt(id), before);
    const kim = { actor: { ...ALEX, username: 'kim' }, now: NOW + 2_000 };
    assert.equal(await writes(s, () => s.checked(id, '2026-12-01', kim)), false, 'somebody else with the same page, or a second click');
    assert.equal(await writes(s, () => s.checked(id, '2027-01-14', kim)), false, 'and one that has read it again on the same day');
    assert.deepEqual(due(s, '2026-12-15'), []);
    await s.checked(id, '2027-01-14', { ...kim, now: NOW + DAY });
    assert.deepEqual(state(s, id).slice(0, 3), ['2026-12-16', 'kim', '2027-01-15'], 'a day later, before it is due');
    const none = await s.add('licence', licence({ name: 'No check' }));
    assert.equal(await writes(s, () => s.checked(none, null)), false);
    await s.refused(() => s.checked(99, '2026-12-01'), GONE);
    assert.deepEqual([s.logs(), s.messages()], [[], []]);
});

entries('checked: months end at the last day of a shorter one, and the day is that of the site', async (s) => {
    const id = await s.add('licence', licence({ checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-01' }));
    for (const [now, next] of [['2027-01-31T12:00:00Z', '2027-02-28'], ['2028-01-31T12:00:00Z', '2028-02-29'], ['2028-02-29T12:00:00Z', '2028-03-29'], ['2028-08-31T12:00:00Z', '2028-09-30']] as const) {
        await s.checked(id, String(state(s, id)[2]), { now: Date.parse(now) });
        assert.deepEqual(state(s, id).slice(0, 3), [now.slice(0, 10), 'alex', next]);
    }
    await s.change(id, licence({ checkEvery: 1, checkUnit: 2, nextCheckOn: '2028-02-29' }));
    await s.checked(id, '2028-02-29', { now: Date.parse('2028-02-29T12:00:00Z') });
    assert.equal(state(s, id)[2], '2029-02-28');

    const at = Date.parse('2027-06-14T12:30:00Z');
    for (const [zone, day, next] of [['Pacific/Auckland', '2027-06-15', '2028-06-15'], ['America/New_York', '2027-06-14', '2028-06-14']] as const) {
        setting(s.file, 'general.timezone', zone);
        sql(s.file, "UPDATE SoftwareEntries SET NextCheckOn = '2027-06-15', CheckedOn = NULL");
        assert.deepEqual(due(s, s.access.read((db) => today(zoneOfDb(db), at))), day === '2027-06-15' ? ['1 check 2027-06-15 soon'] : [], zone);
        await s.checked(id, '2027-06-15', { now: at });
        assert.deepEqual(state(s, id).slice(0, 3), [day, 'alex', next], zone);
    }
});

entries('renewed: the same entry has a later end and stays on its devices; sent again it is one renewal', async (s) => {
    const pc = s.computer('PC'), unit = s.unitOf(pc, 'A'), id = await s.add('licence', licence({ key: 'OLD-1', endsOn: '2026-12-31', notes: 'by phone', checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02' }));
    s.put(id, unit);
    const links = s.links();
    assert.equal(await s.renew(id, '2026-12-31', ' 2027-12-31 ', { requestId: 'r1' }, { now: NOW + 1_000 }), id);
    assert.deepEqual([state(s, id), s.key(id), s.links()], [[null, null, '2027-01-02', '2027-12-31', null, 5], 'OLD-1', links], 'without a key and seats both stay');
    const at = s.updatedAt(id);
    assert.ok(at!.startsWith('2026-12-15T12:00:01'), at!);
    // The answer was lost: the same request again, although the end is another one by now
    assert.equal(await writes(s, () => s.renew(id, '2026-12-31', '2027-12-31', { requestId: 'r1' }, { now: NOW + 5_000 })), false);
    await s.refused(() => s.renew(id, '2026-12-31', '2028-12-31'), MEANWHILE);
    await s.renew(id, '2027-12-31', '2028-12-31', { key: ' NEW\nKEY ', seats: 7 });
    assert.deepEqual([state(s, id).slice(3), s.key(id), s.stored()[0]!.at(-1)], [['2028-12-31', null, 7], 'NEW\nKEY', 'by phone']);
    assert.ok(!JSON.stringify(rows(s.file, 'SELECT * FROM ScanRequests')).includes('KEY'));
});

entries('renewed: what is refused', async (s) => {
    const pc = s.computer('PC', 3), units = ['A', 'B', 'C'].map((number) => s.unitOf(pc, number)), id = await s.add('licence', licence({ key: 'KEEP', endsOn: '2027-01-31', seats: 5 }));
    const system = await s.add('software', software({ endsOn: '2027-01-31' })), open = await s.add('licence', licence({ name: 'Open' }));
    for (const to of ['2027-01-31', '2027-01-30', '2020-01-01']) await s.refused(() => s.renew(id, '2027-01-31', to), 'The new end must be after Jan 31, 2027.');
    for (const to of ['2028-02-30', 'soon']) await s.refused(() => s.renew(id, '2027-01-31', to), NO_DAY);
    for (const [from, to] of [[null, '2028-01-31'], ['2027-01-31', null], ['2027-01-31', ' ']] as const) await s.refused(() => s.renew(id, from, to), INVALID);
    await s.refused(() => s.renew(open, '2027-01-31', '2028-01-31'), MEANWHILE);
    await s.refused(() => s.renew(99, '2027-01-31', '2028-01-31'), GONE);
    for (const requestId of [null, ' ']) await s.refused(() => s.renew(id, '2027-01-31', '2028-01-31', { requestId }), 'The request has no valid id.');
    await s.refused(() => s.renew(id, '2027-01-31', '2028-01-31', { key: 'x'.repeat(4_001) }), 'The licence key can have at most 4000 characters.');
    for (const seats of [0, 100_001]) await s.refused(() => s.renew(id, '2027-01-31', '2028-01-31', { seats }), 'Enter a whole number from 1 to 100000.');
    s.put(id, ...units);
    await s.refused(() => s.renew(id, '2027-01-31', '2028-01-31', { seats: 2 }), 'Adobe CC has 3 seats in use. Fewer are not possible.');
    sql(s.file, 'UPDATE SoftwareEntries SET Seats = 1 WHERE Id = ?', id);
    await s.renew(id, '2027-01-31', '2028-01-31', { seats: 2 });
    assert.equal(state(s, id)[5], 2, 'more than before, although not enough');
    for (const more of [{ seats: 1 }, { key: 'x' }]) await s.refused(() => s.renew(system, '2027-01-31', '2028-01-31', more), INVALID);
    await s.renew(system, '2027-01-31', '2028-01-31', { key: ' ' });
    assert.deepEqual(state(s, system).slice(3), ['2028-01-31', null, null]);
});

entries('no more reminder: for this end and not for the next one, and it can be taken back', async (s) => {
    const id = await s.add('licence', licence({ endsOn: '2027-01-10', checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-05' })), day = '2027-01-06', quiet = () => s.access.read((db) => softwareById(db, id)!.isQuiet);
    assert.equal(quiet(), false);
    assert.equal(await writes(s, () => s.quiet(id, '2026-01-10')), false, 'the end is another one');
    assert.equal(await writes(s, () => s.quiet(id, null)), false, 'there is a reminder already');
    await s.quiet(id, '2027-01-10');
    assert.deepEqual([quiet(), due(s, day), due(s, '2027-02-01')], [true, ['1 check 2027-01-05 past'], ['1 check 2027-01-05 past']], 'the check is still due, and after the end nobody is told either');
    assert.equal(await writes(s, () => s.quiet(id, '2027-01-10')), false);
    await s.quiet(id, null);
    assert.deepEqual([quiet(), due(s, day)], [false, ['1 check 2027-01-05 past', '1 end 2027-01-10 soon']]);
    await s.quiet(id, '2027-01-10');
    await s.renew(id, '2027-01-10', '2027-01-20');
    assert.deepEqual([quiet(), due(s, day)], [false, ['1 check 2027-01-05 past', '1 end 2027-01-20 soon']]);
    await s.refused(() => s.quiet(99, null), GONE);
    const none = await s.add('licence', licence({ name: 'Open' }));
    for (const end of ['2027-01-10', null]) assert.equal(await writes(s, () => s.quiet(none, end)), false);
});

entries('each of the three between opening and saving the form: the save is refused, and one that read again takes none of it back', async (s) => {
    const first = { endsOn: '2027-01-10', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-10' };
    for (const [i, act] of [(id: number) => s.checked(id, '2026-12-10', { now: NOW + 1_000 }), (id: number) => s.renew(id, '2027-01-10', '2028-01-10', {}, { now: NOW + 1_000 }), (id: number) => s.book((c) => quietSoftware(c, id, '2027-01-10'), { now: NOW + 1_000 })].entries()) {
        const name = `Entry ${i}`, id = await s.add('licence', licence({ name, ...first })), opened = s.updatedAt(id);
        await act(id);
        const now = state(s, id);
        await s.refused(() => s.change(id, licence({ name, ...first, notes: 'mine' }), { updatedAt: opened }), MEANWHILE);
        await s.change(id, licence({ name, ...first, notes: 'mine', endsOn: now[3] as string, nextCheckOn: now[2] as string }));
        assert.deepEqual(state(s, id), now, name);
    }
});

entries('what an older release left behind goes with each of them', async (s) => {
    const id = await s.add('licence', licence({ endsOn: '2027-01-10', checkEvery: 1, checkUnit: 1, nextCheckOn: '2026-12-10' }));
    for (const act of [() => s.checked(id, '2026-12-10'), () => s.renew(id, '2027-01-10', '2028-01-10'), () => s.quiet(id, '2028-01-10')]) {
        s.put(id, 4711);
        await act();
        assert.deepEqual(s.links(), []);
    }
});
