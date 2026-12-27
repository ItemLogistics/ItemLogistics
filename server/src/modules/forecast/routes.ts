// GET /api/forecast (#65 step 7e), Admin and Manager, answered as the .NET handler answered it (Program.cs before 7e;
// the answers are recorded in tests/contract/expected/writes-reads.json with every number as written):
// - With the module off: 404 without a body (lib/module-guard.ts).
// - The window: the setting windowDays (module.ts), 30 days without a whole number above 0. The cutoff is
//   now minus the window, compared as EF's text with StockMovements.Timestamp, ChangeType exactly 'Consume'.
// - What came back unused with a kit was not used: its Restock (the one with a KitCheckoutId) is taken off the consume of
//   the same kit checkout. Only if that is since the cutoff too: else it would be taken off what others used.
// - Consumables only (ItemType 0), in Id order; used = the sum of their consumes since the cutoff (a checked int: a sum
//   past the 32 bits answers 500, as .NET's checked sum threw); an item without use is left out.
// - avgDailyUse = used / window and daysRemaining = quantity / avgDailyUse, as doubles; runOutDate = now plus
//   daysRemaining days. Ordered by daysRemaining, stable. Doubles as System.Text.Json writes them (dotnetDouble).
// Two dates are clamped where .NET threw (500, #65): the cutoff at 0001-01-01 00:00:00 for a window past
// it, and the run-out date at 9999-12-31T23:59:59.999Z (and at 0001-01-01 for a negative quantity far enough down).
import type { Hono } from 'hono';
import { all, efDate, type Db, type Row } from '../../db/db.ts';
import { ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { dotnetDouble } from '../../lib/dotnet-number.ts';
import { JsonNumber, type Json } from '../../lib/dotnet-json.ts';
import { refused } from '../../lib/guard.ts';
import { read } from '../manifest.ts';
import { forecast as module } from './module.ts';

const DAY_MS = 86_400_000;
/** DateTime.MinValue and the last millisecond of DateTime.MaxValue, in ms since 1970. */
export const MIN_MS = -62_135_596_800_000;
export const MAX_MS = 253_402_300_799_999;
const INT_MAX = 2_147_483_647;

const clampMs = (ms: number): number => Math.min(Math.max(ms, MIN_MS), MAX_MS);

/** The forecast rows of a database at a time (ms since 1970). */
export function forecast(db: Db, nowMs: number): Json {
    const window = read(db, module.form.windowDays);
    const cutoff = efDate(new Date(clampMs(nowMs - window * DAY_MS)));
    const used = new Map<number, number>(), withKit = new Set<string>();
    const inKit = (m: Row): string => `${Number(m['InventoryItemId'])} ${Number(m['KitCheckoutId'])}`;
    for (const m of all(db, `SELECT "InventoryItemId", "Quantity", "KitCheckoutId" FROM "StockMovements" AS "s" WHERE "s"."ChangeType" = 'Consume' AND "s"."Timestamp" >= ? -- any order`, cutoff)) {
        const id = Number(m['InventoryItemId']);
        if (m['KitCheckoutId'] !== null) withKit.add(inKit(m));
        const sum = (used.get(id) ?? 0) + Number(m['Quantity']);
        if (sum > INT_MAX || sum < -INT_MAX - 1) throw new RangeError('Arithmetic operation resulted in an overflow.');
        used.set(id, sum);
    }
    for (const m of all(db, `SELECT "InventoryItemId", "Quantity", "KitCheckoutId" FROM "StockMovements" AS "s"
        WHERE "s"."ChangeType" = 'Restock' AND "s"."KitCheckoutId" IS NOT NULL AND "s"."Timestamp" >= ? -- any order`, cutoff))
        if (withKit.has(inKit(m))) used.set(Number(m['InventoryItemId']), used.get(Number(m['InventoryItemId']))! - Number(m['Quantity']));
    const rows: { days: number; row: Json }[] = [];
    for (const item of all(db, 'SELECT "Id", "Name", "Quantity" FROM "InventoryItems" WHERE "ItemType" = 0 ORDER BY "Id"')) {
        const total = used.get(Number(item['Id']));
        if (total === undefined || total <= 0) continue;
        const quantity = Number(item['Quantity']);
        const avgDailyUse = total / window;
        const daysRemaining = quantity / avgDailyUse;
        rows.push({
            days: daysRemaining,
            row: {
                id: Number(item['Id']), name: String(item['Name']), quantity, avgDailyUse: new JsonNumber(dotnetDouble(avgDailyUse)),
                daysRemaining: new JsonNumber(dotnetDouble(daysRemaining)),
                runOutDate: new Date(clampMs(Math.floor(nowMs + daysRemaining * DAY_MS))).toISOString(),
            },
        });
    }
    return rows.sort((a, b) => a.days - b.days).map((r) => r.row);
}

export function registerForecastRoutes(app: Hono, db: DbAccess | null, now: () => number): void {
    app.get('/api/forecast', (c) => {
        const stop = refused(c, db, ['Admin', 'Manager']);
        if (stop !== null) return stop;
        const at = now();
        return ok(c, db!.read((d) => forecast(d, at)));
    });
}
