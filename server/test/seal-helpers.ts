// Seals (#460) on a database file of this release, for the seal-*.test.ts: the module is on, which it says in the settings by itself, as no page can
// switch it on yet. A case with a serial number and what is done with its seal, and what a booking asked. Each booking is one second later than the
// one before, as a seal compares times. sealed is a test at whose end the counters are those of the records, and each order fits its rows.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Question, type SealAsked } from '../src/stock/change.ts';
import { withOrdersOf } from './order-helpers.ts';
import { machines } from './machine-helpers.ts';
import { RowRefused, type ScanResult } from '../src/stock/scan-requests.ts';
import { comeBack, type CameBack, type ComeBack } from '../src/stock/seal-return.ts';
import { sealOf, sealsOfItem } from '../src/stock/seal-read.ts';
import { intactAfterAll, lookAt, openSeal, putSeal, wrongNumber, type LookAt } from '../src/stock/seals.ts';
import type { ScanList, ScanRow } from '../src/stock/move.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

/** An item with one numbered piece. */
export interface Case { readonly item: number; readonly unit: number }
/** What a refused booking said: its text, what it asks, and the seal it is about. */
export interface Said { readonly text: string; readonly ask?: string; readonly seal?: SealAsked; readonly row?: number; readonly opens?: SealAsked }

export const SEALS = ['Seals', 'CheckRecords', 'PreparedRecords', 'ScanRequests', 'ItemUnits'] as const;

export function seals(t: TestContext) {
    const s = withOrdersOf(machines(t));
    s.clock.step = 1000;
    const turn = (on: boolean): void => {
        sql(s.file, "DELETE FROM AppSettings WHERE Key = 'module.seals.enabled'");
        if (on) sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.seals.enabled', 'true', '2026-01-01 00:00:00')");
    };
    turn(true);
    let numbers = 0;
    const all = (): string => s.everything() + JSON.stringify(SEALS.map((table) => rows(s.file, `SELECT * FROM ${table}`)));
    const put = async ({ unit }: Pick<Case, 'unit'>, number = `SEAL-${++numbers}`, recordId: number | null = null): Promise<number> => (await s.book((c) => putSeal(c, { unitId: unit, number, recordId }))).id;
    const made = s.machine('Case', 'C1');
    const back = (recordId: number, more: Partial<ComeBack> = {}): Promise<CameBack> => s.book((c) => comeBack(c, { recordId, notes: null, unitId: null, ...more }));
    /** A refused booking wrote nothing at all. */
    const asks = async (booking: () => Promise<unknown>): Promise<Said> => {
        const before = all();
        try {
            await booking();
        } catch (error) {
            assert.ok(error instanceof Error);
            assert.equal(all(), before, error.message);
            if (error instanceof Question) return { text: error.message, ask: error.ask, ...(error.seal === undefined ? {} : { seal: error.seal }) };
            if (error instanceof RowRefused) return { text: error.message, row: error.row, ...(error.seal === undefined ? {} : { seal: error.seal }), ...(error.opens === undefined ? {} : { opens: error.opens }) };
            return { text: error.message };
        }
        return assert.fail('it was booked');
    };
    return {
        ...s, turn, all, asks, put, back,
        /** The one case, and a part for it. */
        box: made, part: s.machine('Radio', 'R1'),
        look: (sealId: number, isIntact: boolean, more: Partial<LookAt> = {}) => s.book((c) => lookAt(c, { sealId, isIntact, placeId: null, recordId: null, ...more })),
        open: (sealId: number) => s.book((c) => openSeal(c, sealId)),
        afterAll: (sealId: number) => s.book((c) => intactAfterAll(c, sealId)),
        wrong: (sealId: number) => s.book((c) => wrongNumber(c, sealId)),
        /** The state of a piece, with how it ended; also the one of all pieces of its item at once. */
        state: ({ unit }: Pick<Case, 'unit'>): string | null => {
            const seal = s.read((db) => sealOf(db, unit)), item = Number(rows(s.file, 'SELECT InventoryItemId AS n FROM ItemUnits WHERE Id = ?', unit)[0]!['n']);
            assert.deepEqual(s.read((db) => sealsOfItem(db, item).get(unit) ?? null), seal, 'one piece and all of them say the same');
            return seal === null ? null : seal.outcome ?? seal.state;
        },
        /** Somebody has the case; the record. */
        lent: ({ item, unit }: Case, by = 'Sam'): Promise<number> => s.out(item, unit, { by }),
        /** Puts a piece into a machine of ours with a list; the record. */
        into: async (what: Case, machine: Pick<Case, 'unit'>, more: Partial<ScanRow> = {}): Promise<number> => {
            await s.move(list([row(what.item, 1, { unitId: what.unit, ...more })], { intoUnitId: machine.unit }));
            return Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords WHERE UnitId = ?', what.unit)[0]!['n']);
        },
        /** A list with these pieces. */
        pieces: (scanned: readonly (Case & Partial<ScanRow>)[], more: Partial<ScanList> = {}): Promise<ScanResult> =>
            s.move(list(scanned.map(({ item, unit, itemId: _, ...said }) => row(item, 1, { unitId: unit, ...said })), more)),
        intoCheck: async ({ item, unit }: Case): Promise<number> => {
            await s.move(list([row(item, 1, { unitId: unit })], { locationId: s.returns }));
            return Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords WHERE UnitId = ?', unit)[0]!['n']);
        },
        /** Where a piece is: its open record. */
        where: ({ unit }: Pick<Case, 'unit'>): string => rows(s.file, 'SELECT CheckedOutBy FROM CheckoutRecords WHERE UnitId = ? AND CheckedInAt IS NULL', unit).map((r) => String(r['CheckedOutBy'])).join() || 'stock',
        checkPlace: (name: string): number => {
            const id = s.shelf(name);
            sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', id);
            return id;
        },
        row: (sealId: number) => rows(s.file, 'SELECT * FROM Seals WHERE Id = ?', sealId)[0],
        later: (ms: number): void => { s.clock.now += ms; },
    };
}
export type Seals = ReturnType<typeof seals>;

export const sealed = (name: string, body: (s: Seals) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = seals(t);
    await body(s);
    s.sound();
    s.fits();
});
export const C1 = 'Case (S/N C1)';
export const ASKED = `${C1} is sealed. Is the seal intact? Reload this page to answer.`;
export const ALONE = `${C1} is sealed. Return it on its own and say whether the seal is intact.`;
export const OPEN = `${C1} was sealed and is open. It has to go to a check place first.`;
export const CHANGED_SEAL = `The seal of ${C1} was changed in the meantime. Scan it again.`;
export const NO_PLACE = `There is no check place for ${C1}. An administrator can add one under Settings > Locations.`;
