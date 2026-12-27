// "Installed Parts" switched off (#11, modules/machines/module.ts): no list goes into a machine and no machine is added or numbered
// (module-off.test.ts has the routes). What is installed stays visible and comes out, gets lost, is found and written off as before,
// and a list that was booked while the module was on still gets its answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { At } from './any-db.ts';
import { groupsOf, installs, L, told } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { answer, stepApp } from './step7-helpers.ts';

const OFF = 'Installing parts is switched off.';
const turn = (file: At, value: string | null): void => (value === null ? sql(file, "DELETE FROM AppSettings WHERE Key = 'module.machines.enabled'")
    : sql(file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.enabled', ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", value));

installs('off, or never switched on: no list goes into a machine, and nothing is saved of it', async (s) => {
    s.client(4, 'C-4', 'Ada', 'Miller');
    const pc = s.clientMachine(4, 'Office PC', 'PC-1');
    for (const value of ['false', null]) {
        turn(s.file, value);
        for (const ref of [s.laptop.ref, pc, { kind: 'own', id: 999 } as const]) await assert.rejects(s.into(ref, [row(s.ram, 2)]), { message: OFF });
        await assert.rejects(s.move(list([row(s.ram)], { intoUnitId: s.laptop.unit, locationId: s.shelf(`Shelf ${value}`), to: 'Kim' })), { message: OFF });
        assert.deepEqual([told(s, s.ram), s.saved()], [[], []]);
    }
    turn(s.file, 'true');
    await s.into(s.laptop.ref, [row(s.ram, 2)]);
    assert.deepEqual(told(s, s.ram), [[2, L, s.laptop.unit, 'open']]);
});

installs('switched off with parts inside: they are seen, lost, found, written off and taken out, by a button and by a list', async (s) => {
    const booked = list([row(s.ram, 5)], { intoUnitId: s.laptop.unit }), first = await s.move(booked);
    turn(s.file, 'false');
    assert.deepEqual(await s.move(booked), first, 'sent again: the answer of the booking');
    assert.equal(told(s, s.ram).length, 1);
    const { call } = stepApp(s.file), read = async (): Promise<Record<string, unknown>> => JSON.parse((await answer(await call(`/api/inventory/item/${s.ram}`)))[2]) as Record<string, unknown>;
    assert.equal((await read())['installed'], 5);
    const idOf = (where: string): number => Number(rows(s.file, `SELECT max(Id) AS n FROM CheckoutRecords WHERE ${where}`)[0]!['n']);
    const lose = async (): Promise<number> => { await s.lose(idOf('CheckedInAt IS NULL')); return idOf('IsLost = 1'); };
    const lost = await lose();
    await s.found(lost);
    assert.equal(groupsOf(s, s.ram).reduce((sum, g) => sum + g.quantity, 0), 5);
    await s.move(list([row(s.ram, 2)]));
    assert.equal((await read())['installed'], 3);
    await s.back(idOf('CheckedInAt IS NULL'));
    assert.equal((await read())['installed'], undefined);
    turn(s.file, 'true');
    await s.into(s.laptop.ref, [row(s.ram)]);
    turn(s.file, 'false');
    const gone = await lose();
    await s.writeOff(gone);
    assert.notEqual(rows(s.file, 'SELECT WrittenOffAt FROM CheckoutRecords WHERE Id = ?', gone)[0]!['WrittenOffAt'], null);
});
