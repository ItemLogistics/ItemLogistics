// The rows of the records #65 step 7c adds before the simple APIs move to Node (writes/reads.mjs, the key states and
// body cases of writes/v1.mjs, the cost and vendor cases, the lookups offline and online), with their ids. Added by
// `seed-contract.mjs <data dir> writes` after the rows of the notification writes (lib/notify-fixtures.mjs), so every
// id before them stays as it was. As everywhere in phase B, each write case has rows of its own; the GET cases of
// reads read these rows beside the others. Rows that depend on the clock (purchase dates, movements, the grace of a
// rotated key) are written relative to the time of the seed: a purchase date on the 1st of a month, so the months
// owned are the same all day; a movement or a grace end an hour or days away from it. seedApiWrites checks that every
// row gets the id listed here. The Node ports' tests read NAMES, ITEMS and COSTS (server/test/decimal.test.ts,
// dotnet-case.test.ts) to recompute the recorded answers.
import { createHash } from 'node:crypto';
import { FIXTURES, SEED_TIME as T, USERS } from './fixtures.mjs';
import { W } from './write-fixtures.mjs';
import { P } from './page-fixtures.mjs';
import { N } from './notify-fixtures.mjs';

const counter = start => names => Object.fromEntries(names.map(name => [name, start++]));
const lastOf = (...lists) => Math.max(...lists.flatMap(l => Object.values(l)));
export const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;

// The names of ordering and matching (#65 D11): case, umlauts, ß, dotless and dotted i, the Kelvin sign U+212A, digits
// and punctuation. Items in one location, so one q lists them all; vendors with one mail domain, so one search does.
export const NAMES = ['apple', 'Apple', 'Äpfel', 'Zebra', 'zebra-2', 'straße', 'STRASSE', 'ılık', 'İzmir', 'Kelvin',
    '10 bolts', '9 bolts', '(spare)', '_tmp'];
export const SORT_BIN = 'Sort Bin';
export const VENDOR_DOMAIN = 'sort.example.test';

// The key states with a key row (writes/v1.mjs; unknown and blank keys have none), the stock POSTs they are sent to
// beside the GET, and the states whose key works today
const keyStates = ['bearer', 'bearerLower', 'twoHeaders', 'spaces', 'disabled', 'graceInside', 'gracePast'];
const KEY_USES = ['Consume', 'Restock'];
const KEY_WORKS = ['bearer', 'bearerLower', 'spaces', 'graceInside'];
// [state, row name]: a row per GET case and per stock POST case, each also with the api module off (Off). The rows of
// the POSTs come last, so the ids of the GET rows stay as they were.
const KEY_ROWS = [
    ...keyStates.flatMap(s => [[s, s], [s, `${s}Off`]]),
    ...keyStates.flatMap(s => KEY_USES.flatMap(u => [[s, `${s}${u}`], [s, `${s}${u}Off`]])),
];

// name -> [item name, type, quantity, more]
export const ITEMS = {
    // reads: the names; apple, Zebra and 9 bolts are low on stock
    ...Object.fromEntries(NAMES.map((Name, i) => [`name${i}`, [Name, CONSUMABLE, Name === '10 bolts' ? 10 : 4, {
        Location: SORT_BIN,
        MinimumQuantity: { apple: 5, Zebra: 4, '9 bolts': 9, '10 bolts': 9 }[Name] ?? 0,
        Quantity: { apple: 2, Zebra: 0, '9 bolts': 9 }[Name],
    }]])),
    // reads, by SKU: a reusable and a consumable with one SKU (the reusable first by name), and a SKU with Ä
    skuTool: ['A Shared Anvil', REUSABLE, 1, { SKU: 'A-SHARED' }],
    skuStock: ['B Shared Bucket', CONSUMABLE, 5, { SKU: 'A-SHARED' }],
    skuUmlaut: ['A Umlaut Stock', CONSUMABLE, 5, { SKU: 'A-Ä-1' }],
    // reads, valuation: reusables bought on the 1st of a month n months ago, with a useful life and a unit cost each
    ...Object.fromEntries(['0', '1', '6', '13', '36', '59', '60', '61', 'ahead', 'life0', 'lifeNull', 'noDate', 'tieB', 'tieA',
        'noCategory', 'uncategorized', 'twinOne', 'twinTwo'].map(n => [`v${n}`, [`V Value ${n}`, REUSABLE, 1]])),
    vKit: ['V Value Kit', KIT, 1],
    vConsumable: ['V Value Glue', CONSUMABLE, 3],
    // reads, forecast: consumables with Consume movements an hour, 29 and 31 days ago
    fPaper: ['F Paper', CONSUMABLE, 30],
    fInk: ['F Ink', CONSUMABLE, 5],
    fEmpty: ['F Empty', CONSUMABLE, 0],
    fTieB: ['F Tie B', CONSUMABLE, 7],
    fTieA: ['F Tie A', CONSUMABLE, 7],
    fTool: ['F Tool', REUSABLE, 2],
    fKitReturn: ['F Kit Tape', CONSUMABLE, 12],
    // v1: the item the key states read (and the one their stock POSTs that are refused today are sent to, which no case
    // changes), a consume that crosses the minimum, the bodies that are refused
    keyTarget: ['K Target', CONSUMABLE, 8],
    crossing: ['K Crossing', CONSUMABLE, 5, { MinimumQuantity: 4 }],
    noType: ['K No Type', CONSUMABLE, 5],
    emptyBody: ['K Empty Body', CONSUMABLE, 5],
    nullBody: ['K Null Body', CONSUMABLE, 5],
    textQuantity: ['K Text Quantity', CONSUMABLE, 5],
    fraction: ['K Fraction', CONSUMABLE, 5],
    // modules: cost dates in three forms and a unit cost sent as a text; an item with a cost and a sheet, deleted
    costDe: ['C Date De', CONSUMABLE, 2],
    costIso: ['C Date Iso', CONSUMABLE, 2],
    costGarbage: ['C Date Garbage', CONSUMABLE, 2],
    costText: ['C Cost Text', CONSUMABLE, 2],
    deleteWithCost: ['C Delete Me', CONSUMABLE, 2],
    // lookups, offline (German, a missing item id) and online (phase L, each lookup on an item of its own)
    sdsDe: ['L Solvent De', CONSUMABLE, 4],
    sdsAttach: ['L Acetone', CONSUMABLE, 4],
    sdsCidOnly: ['L Toluene', CONSUMABLE, 4],
    sdsMiss: ['L Pool Bleach', CONSUMABLE, 4],
    sdsLarge: ['L Benzene', CONSUMABLE, 4],
    // v1, the stock POSTs of the key states: a key that works today consumes or restocks one on an item of its own (last,
    // so every id before them stays as it was)
    ...Object.fromEntries(KEY_WORKS.flatMap(s => KEY_USES.map(u => [`post:${s}${u}`, [`K ${s} ${u}`, CONSUMABLE, 5]]))),
};

const item = counter(lastOf(N.item) + 1)(Object.keys(ITEMS));
export const A = {
    item,
    // The categories of the valuation: one named Uncategorized (the name of no category), two names that differ in case
    // only (a name is unique in the database)
    category: counter(lastOf(P.category) + 1)(['uncategorized', 'twinOne', 'twinTwo']),
    // A key row per key-state case and per twin with the api module off (-off)
    apiKey: counter(lastOf(W.apiKey) + 1)(KEY_ROWS.map(([, name]) => name)),
    // "ak", the state, filled up to the 47 characters of a real key; a grace key's current key ends in "c"
    keyOf: name => `inv_ak${name}`.padEnd(47, '0'),
    currentKeyOf: name => `inv_ak${name}`.padEnd(46, '0') + 'c',
    unknownKey: 'inv_akunknown'.padEnd(47, '0'),
    vendor: counter(lastOf(W.vendor) + 1)([...NAMES.map((_, i) => `name${i}`), 'phone', 'reuse', 'update']),
    vendorPhone: '+49 30 7654321',
    vendorReuse: 'A Reuse Vendor',
    sds: counter(lastOf(W.sds) + 1)(['attachOld', 'deleteWithCost']),
    // The stored product data: refreshed offline in German, refreshed online, and answered from the database online
    metadata: counter(lastOf(W.metadata) + 1)(['refreshDe', 'refreshOnline', 'stored']),
    // Barcodes: offline in German; online one per case (none of them is cached before its case)
    barcode: {
        missDe: '4000000000086', refreshDe: '4000000000093', isbn: '9780000000002', upc: '4000000000024', stored: '4000000000031',
        wrongType: '4000000000048', offStatus0: '4000000000055', notFound: '4000000000062', refreshOnline: '4000000000079',
        // The saved lookup that lookup-cache-clear deletes (#65 step 7f)
        cleared: '4000000000109',
    },
};

const pad = n => String(n).padStart(2, '0');
const stamp = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
// The 1st of the month n months before now (n < 0: after), as EF writes a DateOnly
const monthStart = (now, n) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
};
const ago = (now, ms) => stamp(new Date(now.getTime() - ms));
const HOUR = 3600e3, DAY = 24 * HOUR;
const sha = key => createHash('sha256').update(key).digest('hex');

// [item, unit cost, months ago (null: no date), useful life, quantity, category]: equal line values for the tie (B
// before A by id), every case of the depreciation, a kit and a consumable with a date (not depreciated)
export const COSTS = (C, tools, cables) => [
    ['v0', '120.00', 0, 36, 1, tools], ['v1', '2.50', 1, 1, 3, tools], ['v6', '1.333', 6, 7, 997, tools],
    ['v13', '19.999', 13, 13, 1, cables], ['v36', '79228162514.2643', 36, 60, 3, tools], ['v59', '0.1', 59, 60, 1, tools],
    ['v60', '0.0', 60, 60, 3, cables], ['v61', '0', 61, 60, 1, tools], ['vahead', '2.50', -2, 7, 1, tools],
    ['vlife0', '2.50', 13, 0, 1, tools], ['vlifeNull', '120.00', 6, null, 0, tools], ['vnoDate', '1.333', null, 36, 3, tools],
    ['vtieB', '2.50', 6, 13, 3, tools], ['vtieA', '2.50', 6, 13, 3, tools], ['vnoCategory', '19.999', 6, 13, 1, null],
    ['vuncategorized', '0.1', 6, 13, 1, C.uncategorized], ['vtwinOne', '2.50', 6, 13, 1, C.twinOne],
    ['vtwinTwo', '1.333', 6, 13, 1, C.twinTwo], ['vKit', '19.999', 6, 13, 1, tools], ['vConsumable', '0.1', 6, 7, 3, tools],
];

// seedApiWrites(db, now): adds the rows in one transaction and returns the number of items. Throws when a row does not
// get the id listed for it.
export function seedApiWrites(db, now = new Date()) {
    const sql = (text, ...a) => db.prepare(text).run(...a);
    const add = (table, row) => Number(sql(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`,
        ...Object.values(row)).lastInsertRowid);
    const at = (want, table, row) => {
        const got = add(table, row);
        if (got !== want) throw new Error(`${table}: id ${got}, lib/api-fixtures.mjs expects ${want}`);
        return got;
    };
    const admin = db.prepare('SELECT Id FROM Users WHERE Username = ?').get(USERS.admin.username);
    const { item: I, category: C, apiKey: K, vendor: V } = A;
    const { tools, cables } = FIXTURES.category;
    const costs = COSTS(C, tools, cables);
    const categoryOf = Object.fromEntries(costs.map(([name, , , , , category]) => [name, category]));
    const quantityOf = Object.fromEntries(costs.map(([name, , , , quantity]) => [name, quantity]));

    sql('BEGIN');
    at(C.uncategorized, 'Categories', { Name: 'Uncategorized', Color: '#6c757d', LocationRequired: 0 });
    at(C.twinOne, 'Categories', { Name: 'V Twin', Color: '#6c757d', LocationRequired: 0 });
    at(C.twinTwo, 'Categories', { Name: 'V twin', Color: '#6c757d', LocationRequired: 0 });
    for (const [name, [Name, ItemType, Quantity, more]] of Object.entries(ITEMS))
        at(I[name], 'InventoryItems', {
            Name, Quantity: quantityOf[name] ?? Quantity, Description: null, Location: ItemType === KIT ? null : 'Shelf A',
            LocationRequired: 0, SKU: null, MinimumQuantity: 0, CategoryId: name in categoryOf ? categoryOf[name] : tools,
            IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
            ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
            ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
            ...Object.fromEntries(Object.entries(more ?? {}).filter(([, v]) => v !== undefined)),
        });
    add('KitComponents', { KitItemId: I.vKit, ComponentItemId: I.fKitReturn, Quantity: 1 });

    for (const [name, UnitCost, months, life, , ] of costs)
        add('ItemCosts', {
            InventoryItemId: I[name], UnitCost, PurchaseDate: months === null ? null : monthStart(now, months),
            UsefulLifeMonths: life, UpdatedAt: T,
        });
    add('ItemCosts', { InventoryItemId: I.deleteWithCost, UnitCost: '4.20', PurchaseDate: null, UsefulLifeMonths: null, UpdatedAt: T });

    // The forecast: Consume counts, any other change type and a lower-case "consume" do not, nor a reusable's
    const move = (name, ChangeType, Quantity, Timestamp, more = {}) => add('StockMovements', {
        InventoryItemId: I[name], ChangeType, Quantity, Timestamp, UserId: admin.Id, Username: USERS.admin.username, ...more,
    });
    move('fPaper', 'Consume', 6, ago(now, HOUR));
    move('fPaper', 'Consume', 4, ago(now, 29 * DAY));
    move('fPaper', 'Consume', 50, ago(now, 31 * DAY));
    move('fInk', 'Consume', 1, ago(now, HOUR));
    move('fInk', 'consume', 50, ago(now, HOUR));
    move('fInk', 'Restock', 9, ago(now, HOUR));
    move('fEmpty', 'Consume', 2, ago(now, HOUR));
    move('fTieB', 'Consume', 3, ago(now, 2 * DAY));
    move('fTieA', 'Consume', 3, ago(now, 2 * DAY));
    move('fTool', 'Consume', 1, ago(now, HOUR));
    move('fKitReturn', 'Consume', 3, ago(now, 5 * DAY), { Notes: "Kit 'V Value Kit' checkout" });
    move('fKitReturn', 'Restock', 2, ago(now, 4 * DAY), { Notes: "Kit 'V Value Kit' return" });

    // The keys of the key states: a disabled one, and two rotated ones whose old key is the case's key, its grace ending
    // an hour after the seed and an hour before it
    for (const [state, name] of KEY_ROWS) {
        const grace = state.startsWith('grace');
        const key = grace ? A.currentKeyOf(name) : A.keyOf(name);
        at(K[name], 'ApiKeys', {
            Name: `a-${name}`, KeyHash: sha(key), Prefix: key.slice(0, 8), Enabled: state === 'disabled' ? 0 : 1, CreatedAt: T,
            ...(grace ? {
                RotatedAt: T, PreviousKeyHash: sha(A.keyOf(name)),
                PreviousKeyExpiresAt: ago(now, state === 'graceInside' ? -HOUR : HOUR),
            } : {}),
        });
    }

    NAMES.forEach((Name, i) => at(V[`name${i}`], 'Vendors', { Name, Email: `v${i}@${VENDOR_DOMAIN}`, CreatedAt: T, UpdatedAt: T }));
    at(V.phone, 'Vendors', { Name: 'A Phone Vendor', Phone: A.vendorPhone, Email: 'Mixed.Case@Vendor.Example.Test', CreatedAt: T, UpdatedAt: T });
    at(V.reuse, 'Vendors', { Name: A.vendorReuse, CreatedAt: T, UpdatedAt: T });
    at(V.update, 'Vendors', { Name: 'A Update Vendor', CreatedAt: T, UpdatedAt: T });

    const sheet = { Source: 'PubChem', ChemicalName: 'Acetone', Cid: '180', CasNumber: '67-64-1', SignalWord: 'Danger', FetchedAt: T };
    at(A.sds.attachOld, 'SafetyDataSheets', { InventoryItemId: I.sdsAttach, ...sheet, ChemicalName: 'Old Acetone' });
    at(A.sds.deleteWithCost, 'SafetyDataSheets', { InventoryItemId: I.deleteWithCost, ...sheet });

    const B = A.barcode;
    at(A.metadata.refreshDe, 'ProductMetadata', { Barcode: B.refreshDe, Source: 'upcitemdb', Name: 'Old De Name', FetchedAt: T });
    at(A.metadata.refreshOnline, 'ProductMetadata', { Barcode: B.refreshOnline, Source: 'upcitemdb', Name: 'Old Online Name', FetchedAt: T });
    at(A.metadata.stored, 'ProductMetadata', { Barcode: B.stored, Source: 'openfoodfacts', Name: 'Stored Cocoa', Brand: 'Example Foods', FetchedAt: T });
    // Only where the table is (m0007, #65 step 7f): a build before it records the Clear without a row
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'LookupCache'").get() !== undefined)
        add('LookupCache', { Service: 'upcitemdb', Query: B.cleared, Version: 1, Outcome: 'miss', Result: null, FetchedAt: T, ExpiresAt: '2099-01-01 00:00:00' });
    sql('COMMIT');
    return Object.keys(I).length;
}
