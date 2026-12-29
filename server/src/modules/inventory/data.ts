// What the Inventory page shows (#65 step 10h, read only; IndexModel.OnGetAsync before): the items, or those a search
// finds, narrowed to a category, a state and a kind, in one of the orders of sort.ts (#199). The caller gives one read
// transaction (DbAccess.readPaged); items, tags, serial numbers and matches are read in pages, so a long list leaves the
// event loop free. The rest is read in one go: the categories, the kits' members and the safety data sheets.
import { all, type Db } from '../../db/db.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { addDays } from '../../lib/zone.ts';
import { textOrNull } from '../../stock/dto.ts';
import { inCheckByItem } from '../../stock/check-places.ts';
import { inBoth } from '../../stock/code-forms.ts';
import { itemsWithCondition } from '../../stock/conditions.ts';
import { EXPIRY_DAYS, expiryDue, kitsOut, maintenanceDue, overdueItems } from '../../stock/due.ts';
import { byCulture } from '../../stock/item-row.ts';
import { formCategories, type FormCategory } from '../../stock/item-form.ts';
import { CONSUMABLE, int32, isLowStock, itemTags, KIT, REUSABLE, reportItems, type ItemType, type ReportItem } from '../../stock/items.ts';
import { matchingIds } from '../../stock/list.ts';
import { installedByItem } from '../../stock/machines.ts';
import { ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import { asideByItem, asideOf } from '../../stock/order-lines.ts';
import { serialNumbers } from '../../stock/units.ts';
import { hasAssetNumbers } from '../asset-number/name.ts';
import type { ModuleMap } from '../registry.ts';
import { addNames, pictogramNames } from './pictograms.ts';
import { ROW_STATES, sortOf, sortRows, sortText, type RowState, type SortTexts } from './sort.ts';

/**
 * The states ?state= asks for: low stock; a consumable that has expired or expires soon, in stock or set aside; lost pieces; pieces in check; something set aside in a prepared order (#454);
 * pieces installed in a machine; pieces with a condition (#455); something out with somebody, of a kit the kit itself; something available; a checkout that is overdue; maintenance that is due, not of an
 * item that is out for it. The rules of exp, late and maint are in stock/due.ts.
 */
export const STATES = ['low', 'exp', 'lost', 'check', 'aside', 'inst', 'cond', 'out', 'free', 'late', 'maint'] as const;
export type State = (typeof STATES)[number];
/** The kinds ?type= asks for. */
export const KINDS = { reusable: REUSABLE, consumable: CONSUMABLE, kit: KIT } as const satisfies Record<string, ItemType>;
export type Kind = keyof typeof KINDS;
const isKind = (text: string | null): text is Kind => text !== null && Object.hasOwn(KINDS, text);

/**
 * What the address asks for; of a name given twice the first counts, and a blank, an unreadable or an unknown value is none, as
 * is the state of a module that is off.
 */
export interface InventoryQuery {
    readonly search: string | null;
    readonly category: number | null;
    readonly state: State | null;
    readonly type: Kind | null;
    /** As the address has it (sort.ts), empty for the order without one */
    readonly sort: string;
    /** The item that is shown beside the list, and the one that is shown wide */
    readonly item: number | null;
    readonly open: number | null;
    /** Only the row of this item is asked for, and the rows of the kits and the parts that share its stock */
    readonly row: number | null;
    /** What an import or a delete came to: "ok:", "warn:" or "error:" and a finished text */
    readonly message: string | null;
}

export function inventoryQuery(url: string, modules: ModuleMap = {}): InventoryQuery {
    const text = (name: string): string | null => {
        const first = queryValues(url, name)[0];
        return first === undefined || isBlank(first) ? null : first;
    };
    const number = (name: string): number | null => tryParseInt(trimNet(text(name) ?? ''));
    const type = text('type'), state = STATES.find((s) => s === text('state') && (s !== 'maint' || modules['maintenance'] === true));
    return {
        search: text('q'), category: number('category'), state: state ?? null, type: isKind(type) ? type : null, sort: sortText(sortOf(text('sort'))),
        item: number('item'), open: number('open'), row: number('row'), message: text('importResult'),
    };
}

/** The part of an address that shows the same list with some of it changed, "?..." or nothing. */
export function listQuery(query: InventoryQuery, change: Partial<Pick<InventoryQuery, 'state' | 'type' | 'sort'>> = {}): string {
    const { search, category, state, type, sort } = { ...query, ...change };
    const asked = new URLSearchParams();
    for (const [name, value] of Object.entries({ q: search, category, state, type, sort })) if (value !== null && value !== '') asked.set(name, String(value));
    return asked.size === 0 ? '' : `?${asked}`;
}

export interface InventoryRow {
    readonly item: ReportItem;
    readonly available: number;
    /** All that is worth saying about it, the most urgent first */
    readonly states: readonly RowState[];
    /** By their Id */
    readonly tags: readonly string[];
    /** The serial numbers of its pieces (#10), and their additional ones (#457) while that module is on: what the search field looks in */
    readonly serials: readonly string[];
    /** The hazards of its safety data sheets, the newest sheet first */
    readonly pictograms: readonly string[];
}

export interface InventoryList {
    readonly categories: readonly FormCategory[];
    readonly rows: readonly InventoryRow[];
    /** How many rows each filter would show in the search and the category, with the kind and the state that are chosen now; late and maint are counted only while they are chosen */
    readonly states: ReadonlyMap<State | null, number>;
    readonly kinds: ReadonlyMap<Kind, number>;
    /** Whether there is a kit at all */
    readonly hasKits: boolean;
    /** Whether anything at all is installed in a machine */
    readonly hasInstalled: boolean;
    /** Whether any piece has a condition */
    readonly hasCondition: boolean;
    /** Whether anything at all is set aside in a prepared order */
    readonly hasAside: boolean;
    /** The items there are, or those the search finds, in every category */
    readonly total: number;
    /** Nothing has the words of the search; these items have similar ones (#237) */
    readonly similar: boolean;
    /** The rows ?row= asks for, whether the filters leave them in the list or not */
    readonly asked: readonly InventoryRow[];
    /** Whether the import can give numbers: the module is on and has a template for items */
    readonly ownNumbers: boolean;
}

/** The hazards of each item, by the names on its sheets, each name once. */
function pictograms(db: Db): Map<number, string[]> {
    const found = new Map<number, string[]>();
    for (const r of all(db, 'SELECT "s"."InventoryItemId", "s"."Pictograms" FROM "SafetyDataSheets" AS "s" ORDER BY "s"."FetchedAt" DESC, "s"."Id"')) {
        const names = pictogramNames(textOrNull(r['Pictograms']));
        if (names.length === 0) continue;
        const id = int32(r['InventoryItemId'], 'InventoryItemId');
        const known = found.get(id) ?? [];
        addNames(known, names);
        found.set(id, known);
    }
    return found;
}

const NONE: readonly string[] = [];

/** The item, the parts of it if it is a kit, and the kits that have one of these in them: a booking of one changes what is available of all. */
const sharing = (db: Db, id: number): Set<number> => new Set([id, ...all(db, `WITH "Shared" AS (SELECT CAST(? AS BIGINT) AS "Id" UNION SELECT "ComponentItemId" FROM "KitComponents" WHERE "KitItemId" = ?)
    SELECT "Id" FROM "Shared" UNION SELECT "KitItemId" FROM "KitComponents" WHERE "ComponentItemId" IN (SELECT "Id" FROM "Shared") -- any order`, id, id).map((r) => int32(r['Id'], 'Id'))]);

/**
 * The text of a row that the search field of the page looks in while someone types (data-search), as inventory-list.js does.
 * place: the location as the row shows it, with the places it is in (#23).
 */
export const rowText = (item: ReportItem, place: string, tags: readonly string[], serials: readonly string[]): string =>
    `${item.name} ${item.sku ?? ''} ${place} ${item.category ?? ''} ${[[...tags].sort(byCulture).join(' '), ...serials].join(' ')}`;

export interface ListOptions {
    readonly modules: ModuleMap;
    readonly canWrite: boolean;
    /** The day in the site's zone, yyyy-MM-dd, and the clock, ms since 1970 */
    readonly today: string;
    readonly now: number;
    readonly texts: SortTexts;
    /** A location as the page shows it (PageContext) */
    place(name: string | null): string;
}

export async function inventoryList(db: Db, query: InventoryQuery, { modules, canWrite, today, now, texts, place }: ListOptions): Promise<InventoryList> {
    const categories = formCategories(db);
    const { items, available } = await reportItems(db);
    const tags = await itemTags(db);
    const serials = await serialNumbers(db, hasAssetNumbers(db));
    const matching = query.search === null ? null : await matchingIds(db, query.search);
    // What the field shows while someone types is found as well (every letter in either case, a text across two columns, both
    // forms of a product code), so that no row goes when a chip or an order sends the same text here
    const typed = inBoth((query.search ?? '').trim()).toLowerCase();
    const holds = (i: ReportItem): boolean => rowText(i, place(i.location), tags.get(i.id) ?? NONE, serials.get(i.id) ?? NONE).toLowerCase().includes(typed);
    const whole = new Set(matching === null ? [] : items.filter(holds).map((i) => i.id));
    // Items with similar words are shown only when nothing holds the text
    const similar = matching?.similar === true && whole.size === 0;
    const found = matching === null ? items : items.filter((i) => whole.has(i.id) || (similar || !matching.similar) && matching.ids.has(i.id));
    const shown = query.category === null ? found : found.filter((i) => i.categoryId === query.category);
    const inCheck = inCheckByItem(db), aside = asideByItem(db), installed = installedByItem(db), away = kitsOut(db), conditioned = await itemsWithCondition(db), soon = addDays(today, EXPIRY_DAYS);
    const hazards = modules['sds'] === true ? pictograms(db) : new Map<number, string[]>();
    const rowOf = (item: ReportItem): InventoryRow => {
        const free = available.of(item), low = isLowStock(item, free), checked = inCheck.get(item.id) ?? 0, inside = installed.get(item.id) ?? 0, held = aside.pieces.get(item.id) ?? 0;
        // By its date alone, whatever its kind and stock, as the reports have it
        const expired = item.expiry !== null && item.expiry < today;
        const is: Readonly<Record<RowState, boolean>> = {
            expired, low, incomplete: item.type === KIT && free <= 0, lost: item.lost > 0, expiring: item.expiry !== null && !expired && item.expiry <= soon,
            check: checked > 0, aside: asideOf(aside, item.id) > 0, inst: inside > 0, maintenance: item.maintenance > 0, out: item.checkedOut > checked + inside + held || away.has(item.id),
        };
        return {
            item, available: free, states: ROW_STATES.filter((state) => is[state]), tags: tags.get(item.id) ?? NONE,
            serials: serials.get(item.id) ?? NONE, pictograms: hazards.get(item.id) ?? NONE,
        };
    };
    const rows = shown.map(rowOf), related = query.row === null ? new Set<number>() : sharing(db, query.row);
    // The items of a rule that not every page needs are read only for the state that asks for them
    const due = query.state === 'late' ? await overdueItems(db, now)
        : query.state === 'maint' ? new Set(maintenanceDue(db, today).filter((i) => !i.away).map((i) => i.id)) : new Set<number>();
    const expiring = new Set(expiryDue(db, today).map((i) => i.id));
    const has = (row: InventoryRow, state: State): boolean => (state === 'exp' ? expiring.has(row.item.id) : state === 'free' ? row.available > 0 : state === 'cond' ? conditioned.has(row.item.id)
        : state === 'late' || state === 'maint' ? due.has(row.item.id) : row.states.includes(state));
    const inState = query.state === null ? rows : rows.filter((row) => has(row, query.state!));
    const ofKind = query.type === null ? rows : rows.filter((row) => row.item.type === KINDS[query.type!]);
    const count = (list: readonly InventoryRow[], fits: (row: InventoryRow) => boolean): number => list.reduce((n, row) => n + Number(fits(row)), 0);
    return {
        asked: items.filter((i) => related.has(i.id)).map(rowOf), categories, total: found.length, similar, hasKits: items.some((i) => i.type === KIT), hasInstalled: installed.size > 0, hasCondition: conditioned.size > 0,
        hasAside: aside.pieces.size + aside.consumables.size > 0,
        rows: await sortRows(query.type === null ? inState : inState.filter((row) => row.item.type === KINDS[query.type!]), sortOf(query.sort), texts),
        states: new Map<State | null, number>([[null, ofKind.length], ...STATES.map((state) => [state, count(ofKind, (row) => has(row, state))] as const)]),
        kinds: new Map((Object.keys(KINDS) as Kind[]).map((kind) => [kind, count(inState, (row) => row.item.type === KINDS[kind])])),
        ownNumbers: canWrite && modules['numbers'] === true && numberTemplates(db).some((n) => n.kind === ITEM_NUMBER),
    };
}
