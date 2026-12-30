// The stock functions (src/stock) on a database file of this release: items to book on, a booking as alex, and what it
// left behind: the counters, the records, the log, the ledger, the messages, and whether counters and records agree
// (the check of the start, src/stock/counter-check.ts).
import assert from 'node:assert/strict';
import { SERVER, type Who } from '../src/audit/who.ts';
import type { Json } from '../src/lib/dotnet-json.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import type { Db } from '../src/db/db.ts';
import { bookStock, type StockChange } from '../src/stock/change.ts';
import { CONSUMABLE, KIT, REUSABLE } from '../src/stock/items.ts';
import { accessTo } from './any-db.ts';
import { addItem, NOW, rows, sql } from './step7-helpers.ts';
import { signinDb } from './signin-helpers.ts';

export { rows, sql };
export const ALEX: Who = { id: 1, username: 'alex', origin: 'page' };
/** NOW as EF writes it. */
export const NOW_TEXT = '2026-12-15 12:00:00';
/** The texts as they are, with their values. */
export const english = (text: string, ...values: unknown[]): string => text.replace(/\{(\d)\}/g, (_, i: string) => String(values[Number(i)]));

export interface Counters {
    readonly quantity: number;
    readonly checkedOut: number;
    readonly lost: number;
}

export function stock(t: { after(fn: () => void): void }) {
    const file = signinDb(t);
    const access = accessTo(file);
    /** What time a booking has that names none: each one is step later than the one before. */
    const clock = { now: NOW, step: 0 };
    const item = (id: number) => rows(file, 'SELECT * FROM InventoryItems WHERE Id = ?', id)[0]!;
    return {
        file, access, item, clock,
        reusable: (name: string, quantity: number, sku: string | null = null): number => {
            const id = addItem(file, name, { quantity, type: REUSABLE });
            sql(file, 'UPDATE InventoryItems SET CheckedOutCount = 0, LostCount = 0, OutForMaintenanceCount = 0, SKU = ? WHERE Id = ?', sku, id);
            return id;
        },
        consumable: (name: string, quantity: number, minimum = 0): number => {
            const id = addItem(file, name, { quantity, type: CONSUMABLE });
            sql(file, 'UPDATE InventoryItems SET MinimumQuantity = ? WHERE Id = ?', minimum, id);
            return id;
        },
        /** A kit of these items, each with how many of it one kit takes. */
        kit: (name: string, parts: readonly (readonly [item: number, perKit: number])[], allowPartial = false): number => {
            const id = addItem(file, name, { quantity: 1, type: KIT });
            sql(file, 'UPDATE InventoryItems SET AllowPartial = ? WHERE Id = ?', allowPartial ? 1 : 0, id);
            for (const [part, perKit] of parts) sql(file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, ?)', id, part, perKit);
            return id;
        },
        /** Items that are gone while rows still name them, as a file from an older version can hold. */
        gone: (...ids: number[]): Promise<void> => access.write(SERVER, (db) => ids.forEach((id) => db.prepare('DELETE FROM InventoryItems WHERE Id = ?').run(BigInt(id)))),
        client: (id: number, number: string | null, first: string, last: string | null): void =>
            sql(file, `INSERT INTO Clients (Id, Number, FirstName, LastName, CreatedAt, UpdatedAt)
                VALUES (?, ?, ?, ?, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, id, number, first, last),
        /** Books on the tests' clock. */
        book: <T>(body: (change: StockChange) => T, options: { actor?: Who; batch?: boolean; access?: DbAccess; now?: number } = {}): Promise<T> => {
            clock.now += clock.step;
            return bookStock(options.access ?? access, options.actor ?? ALEX, english, () => options.now ?? clock.now, body, { request: null, batch: options.batch ?? false });
        },
        counters: (id: number): Counters => {
            const r = item(id);
            return { quantity: Number(r['Quantity']), checkedOut: Number(r['CheckedOutCount'] ?? 0), lost: Number(r['LostCount'] ?? 0) };
        },
        records: () => rows(file, 'SELECT * FROM CheckoutRecords ORDER BY Id'),
        movements: () => rows(file, 'SELECT * FROM StockMovements ORDER BY Id'),
        logs: () => rows(file, 'SELECT * FROM ActivityLogs ORDER BY Id'),
        messages: (): [string, string, Json][] => rows(file, 'SELECT Kind, Name, Payload FROM Notifications ORDER BY Id')
            .map((r) => [String(r['Kind']), String(r['Name']), JSON.parse(String(r['Payload'])) as Json]),
        /** The items whose counters do not match their records. */
        differences: () => rows(file, `SELECT i.Id FROM InventoryItems i WHERE i.ItemType = 1 AND (
            i.CheckedOutCount <> (SELECT coalesce(sum(r.Quantity), 0) FROM CheckoutRecords r WHERE r.InventoryItemId = i.Id AND r.CheckedInAt IS NULL)
            OR i.LostCount <> (SELECT coalesce(sum(r.Quantity), 0) FROM CheckoutRecords r WHERE r.InventoryItemId = i.Id AND r.IsLost = 1))`),
        /** Everything a booking writes, to show that a refused one wrote nothing. */
        everything: (): string => JSON.stringify(['InventoryItems', 'CheckoutRecords', 'StockMovements', 'ActivityLogs', 'Notifications',
            'KitComponents', 'KitCheckouts', 'KitConsumableAllocations', 'MaintenanceSchedules', 'MaintenanceVisits']
            .map((table) => rows(file, `SELECT * FROM ${table} ORDER BY Id`))),
    };
}

/** The connection, and the text of every statement prepared on it from here on. */
export function watched<D extends Db>(db: D): { db: D; statements: string[] } {
    const statements: string[] = [];
    const proxy = new Proxy(db, {
        get(target, name) {
            const value = Reflect.get(target, name, target) as unknown;
            if (name !== 'prepare') return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            return (text: string) => {
                statements.push(text);
                return target.prepare(text);
            };
        },
    });
    return { db: proxy, statements };
}

/** The message a booking was refused with. */
export async function refusal(booking: Promise<unknown>): Promise<string> {
    let message = '';
    await assert.rejects(booking, (error: Error) => {
        message = error.message;
        return true;
    });
    return message;
}
