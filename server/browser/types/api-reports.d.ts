// What the server gives the reports and the lists of the modules (server/src/modules/cost, forecast, sds, lookup).

/** GET /api/cost/valuation */
interface Valuation {
    currency: string;
    totalValue: number;
    totalBookValue: number;
    itemsCosted: number;
    byCategory: { category: string; value: number }[];
    items: ValuedItem[];
}
interface ValuedItem {
    id: number;
    name: string;
    quantity: number;
    unitCost: number;
    lineValue: number;
    bookValue: number;
    purchaseDate: string | null;
    usefulLifeMonths: number | null;
    category: string;
}

/** GET /api/forecast: a consumable with how long it lasts, the shortest first. */
interface ForecastItem {
    id: number;
    name: string;
    quantity: number;
    avgDailyUse: number;
    daysRemaining: number;
    runOutDate: string;
}

/** GET /api/metadata: a product that was looked up. */
interface ProductRow extends ProductFound {
    barcode: string;
    fetchedAt: string;
    /** How many items have it */
    linkedCount: number;
}
