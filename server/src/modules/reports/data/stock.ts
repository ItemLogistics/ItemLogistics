// Four tabs over the items (#65 step 9) as ReportService and the page built them: Stock Levels, Take Inventory,
// Incomplete Kits and Expiry.
import { ascending, cultureCompare, sortBy } from '../../../lib/collate.ts';
import { sortInTurns } from '../../../lib/event-loop.ts';
import { daysBetween } from '../../../lib/zone.ts';
import { isLowStock, KIT, REUSABLE, type ItemType, type ReportItem, type ReportItems } from '../../../stock/items.ts';
import { membersByKit, shortfalls, withoutQuantity, type Shortfall } from '../../../stock/kits.ts';
import type { Above } from '../../../stock/place-tree.ts';
import { sumOf } from '../../dashboard/summary.ts';

/** ItemType.ToString, the untranslated text. */
export type TypeName = 'Consumable' | 'Reusable' | 'Kit';
export const typeName = (type: ItemType): TypeName => (type === REUSABLE ? 'Reusable' : type === KIT ? 'Kit' : 'Consumable');

export interface StockRow {
    readonly item: ReportItem;
    readonly available: number;
    readonly low: boolean;
}

export interface StockReport {
    /** By Name (its characters' order) and then Id */
    readonly rows: readonly StockRow[];
    readonly totalItems: number;
    readonly totalQuantity: number;
    readonly lowStockCount: number;
}

export function stockReport(stock: ReportItems): StockReport {
    const rows = stock.items.map((item) => {
        const available = stock.available.of(item);
        return { item, available, low: isLowStock(item, available) };
    });
    return {
        rows, totalItems: rows.length, totalQuantity: sumOf(rows.map((r) => r.item.quantity)),
        lowStockCount: rows.filter((r) => r.low).length,
    };
}

/**
 * Take Inventory: by location and then name in the language, items without a location first. What is in a box comes after what
 * is on its shelf beside it (#23), so that the sheet follows the way of whoever counts.
 */
export async function takeInventory(stock: ReportItems, lang: string, above: Above): Promise<{ item: ReportItem; available: number }[]> {
    const byText = cultureCompare(lang);
    // From the outermost place inwards
    const paths = new Map<string, readonly string[]>([...above].map(([name, places]) => [name, [name, ...places.map((p) => p.name)].reverse()]));
    const path = (place: string | null): readonly (string | null)[] => (place === null ? [null] : paths.get(place) ?? [place]);
    const byPlace = (a: string | null, b: string | null): number => {
        const [from, to] = [path(a), path(b)];
        for (let i = 0; i < from.length && i < to.length; i++) {
            const order = byText(from[i]!, to[i]!);
            if (order !== 0) return order;
        }
        return from.length - to.length;
    };
    return (await sortInTurns(stock.items, (a, b) => byPlace(a.location, b.location), (a, b) => byText(a.name, b.name)))
        .map((item) => ({ item, available: stock.available.of(item) }));
}

export interface IncompleteKit {
    readonly kit: ReportItem;
    readonly buildable: number;
    /** 0: the kit has no items yet */
    readonly memberCount: number;
    readonly shortfalls: readonly Shortfall[];
    /** The items whose quantity per kit is 0 or less, which only a database changed by hand holds */
    readonly withoutQuantity: readonly ReportItem[];
}

/**
 * The kits that cannot be put together even once, by name in the language. A member with a stock below zero gives a
 * count below zero, which is shown as it is.
 */
export function incompleteKits(stock: ReportItems, lang: string): IncompleteKit[] {
    const members = membersByKit(stock, lang);
    const byText = cultureCompare(lang);
    const kits = stock.items.filter((i) => i.type === KIT).map((kit) => ({ kit, buildable: stock.available.of(kit) })).filter((k) => k.buildable <= 0);
    return sortBy(kits, (a, b) => byText(a.kit.name, b.kit.name)).map(({ kit, buildable }) => {
        const own = members.get(kit.id) ?? [];
        return { kit, buildable, memberCount: own.length, shortfalls: shortfalls(stock, own), withoutQuantity: withoutQuantity(stock, own) };
    });
}

/** The days ahead the Expiry tab looks. */
export const EXPIRY_DAYS = 90;

export interface ExpiryRow {
    readonly item: ReportItem;
    readonly expiry: string;
    /** Whole days from today, below 0 when it is over */
    readonly days: number;
}

/** What expired before today and what expires up to 90 days from today, each the earliest day first. */
export function expiryReport(stock: ReportItems, today: string): { expired: ExpiryRow[]; expiring: ExpiryRow[] } {
    const dated = stock.items.flatMap((item) => (item.expiry === null ? [] : [{ item, expiry: item.expiry, days: daysBetween(today, item.expiry) }]));
    const rows = sortBy(dated, (a, b) => ascending(a.expiry, b.expiry));
    return { expired: rows.filter((r) => r.days < 0), expiring: rows.filter((r) => r.days >= 0 && r.days <= EXPIRY_DAYS) };
}
