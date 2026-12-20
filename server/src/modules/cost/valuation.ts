// GET /api/cost/valuation computed as the .NET handler computed it (#65 step 7e, Program.cs before 7e), with
// System.Decimal's arithmetic (lib/decimal.ts), so every number has the digits and the scale .NET wrote ("240.00"
// stays "240.00"; tests/contract/expected/writes-reads.json holds them as written):
// - Every item, in Id order, that has a cost row: lineValue = UnitCost * Quantity.
// - A reusable item with a purchase date and a useful life above 0 is written down straight-line: monthsOwned =
//   (year - purchase year) * 12 + month - purchase month, of today's UTC date; remaining = 1 - monthsOwned / life,
//   clamped to 0..1 (a clamped value is the bound itself, scale 0); bookValue = lineValue * remaining. Any other item:
//   bookValue = lineValue.
// - The category is the item's category name, or "Uncategorized" in the visitor's language; values of one name are
//   added up. byCategory is ordered by value, items by lineValue, both descending and stable.
// - A large valuation is read in pages and written in slices, with the event loop free in between (routes.ts, #65
//   18.5: 20,000 items in under 20 ms of event loop delay at the 99th percentile).
import type { Row } from '../../db/sqlite.ts';
import { Decimal, parseDecimal } from '../../lib/decimal.ts';
import { JsonNumber, toJson, type Json } from '../../lib/dotnet-json.ts';

const REUSABLE = 1;
const ZERO = Decimal.fromInt(0);
const ONE = Decimal.fromInt(1);

/** An ItemCosts row as EF read it. */
export interface Cost {
    readonly unitCost: Decimal;
    /** yyyy-MM-dd, as EF stores a DateOnly. */
    readonly purchaseDate: string | null;
    readonly usefulLifeMonths: number | null;
}

/** An item as the valuation reads it: InventoryItems with its category's name. */
export interface Item {
    readonly id: number;
    readonly name: string;
    readonly quantity: number;
    readonly itemType: number;
    readonly category: string | null;
}

/** A UnitCost text as EF reads a decimal column; a text that is no decimal throws, as EF's read did (500). */
export function readDecimal(text: unknown): Decimal {
    const value = parseDecimal(String(text));
    if (value === null) throw new Error('a decimal column holds no decimal');
    return value;
}

export function costOf(r: Row): Cost {
    return {
        unitCost: readDecimal(r['UnitCost']),
        purchaseDate: r['PurchaseDate'] === null ? null : String(r['PurchaseDate']),
        usefulLifeMonths: r['UsefulLifeMonths'] === null ? null : Number(r['UsefulLifeMonths']),
    };
}

const number = (d: Decimal): JsonNumber => new JsonNumber(d.toJson());

/** The part of the value that is left: 1 - monthsOwned / life, clamped to 0..1. */
export function remainingShare(purchaseDate: string, life: number, today: Date): Decimal {
    const m = purchaseDate.match(/^(\d{4})-(\d\d)-\d\d/);
    if (m === null) throw new Error('a date column holds no date');
    const monthsOwned = (today.getUTCFullYear() - Number(m[1])) * 12 + today.getUTCMonth() + 1 - Number(m[2]);
    return ONE.sub(Decimal.fromInt(monthsOwned).div(Decimal.fromInt(life))).clamp(ZERO, ONE);
}

/** The valuation, item by item in Id order, so a large one can be read and added up in pages. */
export class Valuation {
    private totalValue = ZERO;
    private totalBookValue = ZERO;
    private readonly byCategory = new Map<string, Decimal>();
    private readonly rows: { lineValue: Decimal; row: Json }[] = [];

    private readonly today: Date;
    private readonly currency: string;
    private readonly uncategorized: string;

    constructor(today: Date, currency: string, uncategorized: string) {
        this.today = today;
        this.currency = currency;
        this.uncategorized = uncategorized;
    }

    /** The next item and its cost row. */
    add(item: Item, cost: Cost): void {
        const lineValue = cost.unitCost.mul(Decimal.fromInt(item.quantity));
        this.totalValue = this.totalValue.add(lineValue);
        let bookValue = lineValue;
        if (item.itemType === REUSABLE && cost.purchaseDate !== null && cost.usefulLifeMonths !== null && cost.usefulLifeMonths > 0)
            bookValue = lineValue.mul(remainingShare(cost.purchaseDate, cost.usefulLifeMonths, this.today));
        this.totalBookValue = this.totalBookValue.add(bookValue);
        const category = item.category ?? this.uncategorized;
        this.byCategory.set(category, (this.byCategory.get(category) ?? ZERO).add(lineValue));
        this.rows.push({
            lineValue,
            row: {
                id: item.id, name: item.name, quantity: item.quantity, unitCost: number(cost.unitCost), lineValue: number(lineValue),
                bookValue: number(bookValue), purchaseDate: cost.purchaseDate, usefulLifeMonths: cost.usefulLifeMonths, category,
            },
        });
    }

    /** Everything but the items, then the items by line value; both lists descending and stable. */
    private parts(): { head: Json; items: Json[] } {
        return {
            head: {
                currency: this.currency,
                totalValue: number(this.totalValue),
                totalBookValue: number(this.totalBookValue),
                itemsCosted: this.rows.length,
                byCategory: [...this.byCategory].sort((a, b) => b[1].compare(a[1])).map(([category, value]) => ({ category, value: number(value) })),
            },
            items: [...this.rows].sort((a, b) => b.lineValue.compare(a.lineValue)).map((r) => r.row),
        };
    }

    /** The answer as JSON text, written `slice` items at a time with the event loop free in between. */
    async text(slice = 500): Promise<string> {
        const { head, items } = this.parts();
        const out = [`${toJson(head, 'default').slice(0, -1)},"items":[`];
        for (let i = 0; i < items.length; i += slice) {
            if (i > 0) await new Promise((resolve) => setImmediate(resolve));
            out.push((i > 0 ? ',' : '') + items.slice(i, i + slice).map((item) => toJson(item, 'default')).join(','));
        }
        return `${out.join('')}]}`;
    }
}
