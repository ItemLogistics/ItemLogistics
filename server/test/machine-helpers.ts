// Machines with parts in them (#11) on a database file of this release, for stock-machines, stock-filled and stock-install. Here
// install and lend write the rows by SQL, so that a test can have any state; stock-install books real installations (into).
import { test, type TestContext } from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { openGroups, type Group } from '../src/stock/groups.ts';
import { machinesNow, type MachineRef } from '../src/stock/machines.ts';
import type { ScanRow } from '../src/stock/move.ts';
import { serialKey } from '../src/stock/units.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { pieces } from './unit-helpers.ts';

/** When everything here was installed or went out. */
export const SINCE = '2026-12-01 08:00:00';

export function machines(t: TestContext) {
    const s = pieces(t);
    const last = (table: string): number => Number(rows(s.file, `SELECT max(Id) AS n FROM ${table}`)[0]!['n']);
    const record = (item: number, by: string, more: { quantity?: number; unit?: number | null; client?: number | null; own?: number | null; machine?: number | null }): number => {
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId, ClientId, InstalledInUnitId, InstalledInClientMachineId)
            VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`, item, by, more.quantity ?? 1, SINCE, more.unit ?? null, more.client ?? null, more.own ?? null, more.machine ?? null);
        sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount + ? WHERE Id = ?', more.quantity ?? 1, item);
        return last('CheckoutRecords');
    };
    return {
        ...s,
        /** Changes the file as a release before this one can, or a hand: without a look at the references. */
        raw: (text: string, ...values: readonly number[]): Promise<unknown> => s.access.write(SERVER, (db) => db.prepare(text).run(...values.map(BigInt))),
        /** A client's machine; its Ref. */
        clientMachine: (client: number, name: string, number: string): MachineRef => {
            sql(s.file, 'INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (?, ?, ?, ?, ?)', client, name, number, serialKey(number), SINCE);
            return { kind: 'client', id: last('ClientMachines') };
        },
        /** A new item with one piece that has this number, and with as many without one. */
        machine: (name: string, serial: string, without = 0): { item: number; unit: number; ref: MachineRef } => {
            const item = s.drill(name, 1 + without, 'Shelf A'), unit = s.add(item, serial);
            return { item, unit, ref: { kind: 'own', id: unit } };
        },
        /** Puts pieces of an item, or one numbered piece, into a machine; the Id of the record. */
        install: (item: number, ref: MachineRef, more: { quantity?: number; unit?: number; text?: string } = {}): number =>
            record(item, more.text ?? 'the machine', { ...more, [ref.kind === 'own' ? 'own' : 'machine']: ref.id }),
        /** Somebody has a numbered piece. */
        lend: (item: number, unit: number, by: string, client: number | null = null): number => record(item, by, { unit, client }),
    };
}

export type Machines = ReturnType<typeof machines>;

/** A laptop (L1), a tower (T1) and 8 RAM, all on Shelf A. */
const setUp = (s: Machines) => ({
    laptop: s.machine('Laptop', 'L1'), other: s.machine('Tower', 'T1'), ram: s.drill('RAM', 8),
    into: (ref: MachineRef, scanned: readonly ScanRow[], job: string | null = null) =>
        s.move(list(scanned, { jobNumber: job, ...(ref.kind === 'own' ? { intoUnitId: ref.id } : { intoClientMachineId: ref.id }) })),
    piece: ({ item, unit }: { item: number; unit: number }, recordId: number | null = null): ScanRow => row(item, 1, { unitId: unit, recordId }),
});
export type Fixture = Machines & ReturnType<typeof setUp>;
/** A test at whose end the counters are those of the records and no row points at one that is gone. */
export const installs = (name: string, body: (s: Fixture) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = machines(t), all = { ...s, ...setUp(s) };
    await body(all);
    all.sound();
});
export const L = 'Laptop (S/N L1)', T = 'Tower (S/N T1)';
/** Every record of an item: quantity, holder, machine and whether it is open. */
export const told = (s: Machines, item: number): unknown[] => s.recordsOf(item).map((r) =>
    [r['Quantity'], r['CheckedOutBy'], r['InstalledInUnitId'] ?? r['InstalledInClientMachineId'], r['IsLost'] ? 'lost' : r['CheckedInAt'] === null ? 'open' : 'closed']);
/** The open records of an item as a booking sees them, with the machines where they are now. */
export const groupsOf = (s: Machines, item: number): Group[] => s.read((db) => openGroups(db, item, machinesNow(db, [item])));
