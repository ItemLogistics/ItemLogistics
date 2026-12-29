// The software and the licences (#459) on a database of this release, for the software*.test.ts: entries booked as alex, what is stored, and what is on
// a piece, written by SQL.
import type { TestContext } from 'node:test';
import type { StockChange } from '../src/stock/change.ts';
import { apiDate } from '../src/lib/answers.ts';
import { addSoftware, changeSoftware, deleteSoftware, type SoftwareInput, type SoftwareKind } from '../src/stock/software.ts';
import { rows, setting, sql } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

const NOTHING: SoftwareInput = { name: null, version: null, seats: null, key: null, endsOn: null, remindDays: null, checkEvery: null, checkUnit: null, nextCheckOn: null, notes: null };
export const software = (more: Partial<SoftwareInput> = {}): SoftwareInput => ({ ...NOTHING, name: 'Debian', version: '13', ...more });
export const licence = (more: Partial<SoftwareInput> = {}): SoftwareInput => ({ ...NOTHING, name: 'Adobe CC', seats: 5, ...more });

type Options = NonNullable<Parameters<ReturnType<typeof pieces>['book']>[1]>;
export interface Asked {
    readonly requestId?: string | null;
    /** As the window read it; left out: as it is now */
    readonly updatedAt?: string | null;
    readonly removeKey?: boolean;
}
const asNumbers = (row: Record<string, unknown>): unknown[] => Object.values(row).map((v) => (typeof v === 'bigint' ? Number(v) : v));

export function withSoftware(t: TestContext) {
    const s = pieces(t);
    let requests = 0;
    setting(s.file, 'module.software.enabled', 'true');
    const updatedAt = (id: number): string | null => {
        const found = rows(s.file, 'SELECT UpdatedAt FROM SoftwareEntries WHERE Id = ?', id)[0];
        return found === undefined ? null : apiDate(String(found['UpdatedAt']));
    };
    const all = (): string => JSON.stringify(['SoftwareEntries', 'DeviceSoftware', 'ScanRequests'].map((table) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`)));
    return {
        ...s, updatedAt,
        /** A piece with this number; add is for an entry here. */
        unitOf: s.add,
        add: (kind: SoftwareKind | null, input: SoftwareInput, requestId: string | null = `add ${++requests}`, options: Options = {}): Promise<number> =>
            s.book((c: StockChange) => addSoftware(c, requestId, kind, input), options),
        change: (id: number, input: SoftwareInput, asked: Asked = {}, options: Options = {}): Promise<number> => s.book((c: StockChange) =>
            changeSoftware(c, asked.requestId === undefined ? `change ${++requests}` : asked.requestId, { id, updatedAt: asked.updatedAt === undefined ? updatedAt(id) : asked.updatedAt, removeKey: asked.removeKey ?? false, ...input }), options),
        remove: (id: number): Promise<void> => s.book((c: StockChange) => deleteSoftware(c, id)),
        /** As a device gets it in a later release (#459). */
        put: (id: number, ...units: number[]): void => { for (const unit of units) sql(s.file, "INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (?, ?, '2026-12-01 08:00:00')", id, unit); },
        links: (): unknown[][] => rows(s.file, 'SELECT SoftwareId, UnitId FROM DeviceSoftware ORDER BY Id').map(asNumbers),
        /** Every entry, all but its key and when it was made and changed. */
        stored: (): unknown[][] => rows(s.file, 'SELECT Id, Name, Version, Seats, EndsOn, RemindDays, CheckEvery, CheckUnit, NextCheckOn, Notes FROM SoftwareEntries ORDER BY Id').map(asNumbers),
        key: (id: number): unknown => rows(s.file, 'SELECT LicenceKey FROM SoftwareEntries WHERE Id = ?', id)[0]?.['LicenceKey'],
        /** Refused with this text, and nothing is written, no entry and no request either. */
        refused: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const before = all();
            await s.refuses(booking, text);
            if (all() !== before) throw new Error(`${text} It has written: ${all()}`);
        },
    };
}
export type Software = ReturnType<typeof withSoftware>;
