// The software and the licences (#459) on a database of this release, for the software*.test.ts: entries booked as alex, what is stored, and what is on
// a piece, written by SQL.
import type { TestContext } from 'node:test';
import type { StockChange } from '../src/stock/change.ts';
import { apiDate } from '../src/lib/answers.ts';
import { changeVersion, putSoftware, takeSoftware } from '../src/stock/device-software.ts';
import { licenceKeys, type Opened } from '../src/stock/licence-key.ts';
import { checkedSoftware, quietSoftware } from '../src/stock/software-due.ts';
import { addSoftware, changeSoftware, deleteSoftware, renewSoftware, type SoftwareInput, type SoftwareKind, type SoftwareRenewal } from '../src/stock/software.ts';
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
    const lines: string[] = [], keys = licenceKeys(() => s.access.dataDir, (level, text, fields) => void lines.push(JSON.stringify([level, text, fields])));
    let requests = 0;
    setting(s.file, 'module.software.enabled', 'true');
    const updatedAt = (id: number): string | null => {
        const found = rows(s.file, 'SELECT UpdatedAt FROM SoftwareEntries WHERE Id = ?', id)[0];
        return found === undefined ? null : apiDate(String(found['UpdatedAt']));
    };
    const all = (): string => JSON.stringify(['SoftwareEntries', 'DeviceSoftware', 'ScanRequests'].map((table) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`)));
    const sealed = (id: number): string | null => (rows(s.file, 'SELECT LicenceKey FROM SoftwareEntries WHERE Id = ?', id)[0]?.['LicenceKey'] ?? null) as string | null;
    return {
        ...s, updatedAt, keys,
        /** What the bookings here say in the log about the file of the licence keys. */
        keyLines: lines,
        /** A piece with this number; add is for an entry here. */
        unitOf: s.add,
        add: (kind: SoftwareKind | null, input: SoftwareInput, requestId: string | null = `add ${++requests}`, options: Options = {}): Promise<number> =>
            s.book((c: StockChange) => addSoftware(c, requestId, kind, input, keys), options),
        change: (id: number, input: SoftwareInput, asked: Asked = {}, options: Options = {}): Promise<number> => s.book((c: StockChange) =>
            changeSoftware(c, asked.requestId === undefined ? `change ${++requests}` : asked.requestId, { id, updatedAt: asked.updatedAt === undefined ? updatedAt(id) : asked.updatedAt, removeKey: asked.removeKey ?? false, ...input }, keys), options),
        checked: (id: number, dueOn: string | null, options: Options = {}): Promise<void> => s.book((c: StockChange) => checkedSoftware(c, id, dueOn), options),
        /** from and to: the end the window showed and the new one. */
        renew: (id: number, from: string | null, to: string | null, more: Partial<SoftwareRenewal> & { readonly requestId?: string | null } = {}, options: Options = {}): Promise<number> => s.book((c: StockChange) => {
            const { requestId = `renew ${++requests}`, ...input } = more;
            return renewSoftware(c, requestId, { id, endsOnBefore: from, endsOn: to, key: null, seats: null, ...input }, 'en', keys);
        }, options),
        quiet: (id: number, endsOn: string | null): Promise<void> => s.book((c: StockChange) => quietSoftware(c, id, endsOn)),
        remove: (id: number): Promise<void> => s.book((c: StockChange) => deleteSoftware(c, id)),
        /** An item whose pieces can have software, by its category "Computers". */
        computer: (name: string, quantity = 1): number => {
            const item = s.drill(name, quantity);
            sql(s.file, "INSERT INTO Categories (Name, Color, LocationRequired, HasSoftware) SELECT 'Computers', NULL, 0, 1 WHERE NOT EXISTS (SELECT 1 FROM Categories WHERE Name = 'Computers')");
            sql(s.file, "UPDATE InventoryItems SET CategoryId = (SELECT Id FROM Categories WHERE Name = 'Computers') WHERE Id = ?", item);
            return item;
        },
        /** what: the Id of an entry, or the name and the version of a software. */
        putOn: (unit: number, what: number | readonly [string, string?], requestId: string | null = `put ${++requests}`): Promise<number> => s.book((c: StockChange) =>
            putSoftware(c, requestId, unit, typeof what === 'number' ? { softwareId: what, name: null, version: null } : { softwareId: null, name: what[0], version: what[1] ?? null })),
        takeOff: (unit: number, id: number): Promise<void> => s.book((c: StockChange) => takeSoftware(c, unit, id)),
        /** from: the label the window shows */
        move: (id: number, from: string | null, version: string | null, units: readonly number[] | null, requestId: string | null = `move ${++requests}`): Promise<{ readonly id: number; readonly tookCheck: boolean }> =>
            s.book((c: StockChange) => changeVersion(c, requestId, { softwareId: id, from, version, units: units && units.map((unitId) => ({ unitId })) })),
        /** Written by SQL, whatever the category says. */
        put: (id: number, ...units: number[]): void => { for (const unit of units) sql(s.file, "INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (?, ?, '2026-12-01 08:00:00')", id, unit); },
        links: (): unknown[][] => rows(s.file, 'SELECT SoftwareId, UnitId FROM DeviceSoftware ORDER BY Id').map(asNumbers),
        /** Every entry, all but its key and when it was made and changed. */
        stored: (): unknown[][] => rows(s.file, 'SELECT Id, Name, Version, Seats, EndsOn, RemindDays, CheckEvery, CheckUnit, NextCheckOn, Notes FROM SoftwareEntries ORDER BY Id').map(asNumbers),
        /** The licence key as it is stored; null: none. */
        sealed,
        /** The licence key itself; null: none. */
        key: (id: number): string | null => {
            const stored = sealed(id), found: Opened | null = stored === null ? null : keys.open(stored);
            if (found !== null && !('key' in found)) throw new Error(found.why);
            return found === null ? null : found.key;
        },
        /** Refused with this text, and nothing is written, no entry and no request either. */
        refused: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const before = all();
            await s.refuses(booking, text);
            if (all() !== before) throw new Error(`${text} It has written: ${all()}`);
        },
    };
}
export type Software = ReturnType<typeof withSoftware>;
