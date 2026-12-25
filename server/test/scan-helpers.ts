// "Scan several" (#65 step 10c) on a database file of this release: shelves, kits that are out, a list booked or asked about
// as alex, and the lists that were saved.
import type { Who } from '../src/audit/who.ts';
import { discardUnlessBooked, bookList, type ScanList, type ScanRow } from '../src/stock/move.ts';
import type { ScanResult } from '../src/stock/scan-requests.ts';
import { KIT } from '../src/stock/items.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { rows, sql, stock } from './stock-helpers.ts';

export const row = (itemId: number, quantity = 1, more: Partial<ScanRow> = {}): ScanRow => ({ itemId, quantity, recordId: null, moveAll: false, unitId: null, ...more });
let lists = 0;
export const list = (scanned: ScanList['rows'], more: Partial<ScanList> = {}): ScanList =>
    ({ requestId: `list-${++lists}`, rows: scanned, locationId: null, check: null, to: null, clientId: null, jobNumber: null, intoUnitId: null, intoClientMachineId: null, comesBack: null, ...more });

export interface Options {
    readonly actor?: Who;
    readonly access?: DbAccess;
    readonly now?: number;
}

export function scans(t: { after(fn: () => void): void }) {
    const s = stock(t);
    // Off at first; stock-install-off.test.ts switches it off again
    sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.enabled', 'true', '2026-01-01 00:00:00')");
    const lastId = (table: string): number => Number(rows(s.file, `SELECT max(Id) AS n FROM ${table}`)[0]!['n']);
    return {
        ...s,
        drill: (name = 'Drill', quantity = 10, location: string | null = 'Shelf A'): number => {
            const id = s.reusable(name, quantity);
            sql(s.file, 'UPDATE InventoryItems SET Location = ? WHERE Id = ?', location, id);
            return id;
        },
        shelf: (name: string): number => {
            sql(s.file, 'INSERT INTO Locations (Name) VALUES (?)', name);
            return lastId('Locations');
        },
        /** A kit of these items that Bea has, as kits/kit-book.ts writes it; with its Ids. */
        kitOut: (name: string, parts: readonly number[], quantity = 1): { kit: number; checkout: number } => {
            const kit = s.reusable(name, 0);
            sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', KIT, kit);
            sql(s.file, `INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation)
                VALUES (?, 'Bea', ?, '2026-12-01 08:00:00', 0, 0)`, kit, quantity);
            const checkout = lastId('KitCheckouts');
            for (const part of parts) {
                sql(s.file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', kit, part);
                sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, JobNumber, KitCheckoutId)
                    VALUES (?, 'Bea', ?, '2026-12-01 08:00:00', 0, 'J-5', ?)`, part, quantity, checkout);
                sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount + ? WHERE Id = ?', quantity, part);
            }
            return { kit, checkout };
        },
        move: (l: ScanList, options: Options = {}): Promise<ScanResult> => s.book((c) => bookList(c, l), { ...options, batch: true }),
        find: (id: string, options: Options = {}): Promise<ScanResult | null> => s.book((c) => discardUnlessBooked(c, id), { ...options, batch: true }),
        /** The ids of the booked lists, without the discarded ones. */
        saved: (): string[] => rows(s.file, 'SELECT RequestId FROM ScanRequests WHERE Discarded = 0 ORDER BY Id').map((r) => String(r['RequestId'])),
        out: (item: number): number => s.counters(item).checkedOut,
        place: (item: number): unknown => s.item(item)['Location'],
        recordsOf: (item: number) => rows(s.file, 'SELECT * FROM CheckoutRecords WHERE InventoryItemId = ? ORDER BY Id', item),
        clear: (): void => sql(s.file, 'DELETE FROM Notifications'),
    };
}
