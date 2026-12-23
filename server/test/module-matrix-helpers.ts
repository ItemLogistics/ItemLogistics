// The parts of module-matrix.test.ts (#65 step 15a, #49): which module switches a route off, a value for every parameter of a
// GET route, a database in which every module has something to show, and a reader for the addresses a page leads to.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { KNOWN_SECRET_KEY } from '../src/db/signin-data.ts';
import { decodeOnce, matcher } from '../src/front/match.ts';
import type { ModuleMap } from '../src/modules/registry.ts';
import { TABS as REPORT_TABS } from '../src/modules/reports/tabs.ts';
import { PRIVATE_KEY, PUBLIC_KEY } from '../src/hosting/tunnel/keys.ts';
import { hashKey } from '../src/modules/public-api/keys.ts';
import { ROUTES, type RouteEntry } from '../src/routes/table.ts';
import { sessionId } from '../src/signin/rules.ts';
import { setting, sql } from './notify-helpers.ts';
import { REPOSITORY_WEBROOT } from './pages-helpers.ts';
import { addKey } from './public-api-helpers.ts';
import { at, KIT, reportDb, reusable, type Seed } from './report-helpers.ts';

const DAY = 86_400_000;
/** The clock of the run: 2026-12-22 12:00 UTC. */
export const NOW = Date.UTC(2026, 11, 22, 12);

// The routes a module switches off as a whole. The entries that name their module in the table do not need a line here.
const OWNED: readonly (readonly [string, RegExp])[] = [
    ['sds', /^\/api\/sds(\/|$)/], ['cost', /^\/api\/cost\//], ['forecast', /^\/api\/forecast$/], ['webhooks', /^\/api\/webhooks(\/|$)/],
    ['api', /^\/api\/apikeys(\/|$)/], ['kits', /^\/api\/inventory\/kit\//], ['jobs', /^\/api\/jobs\//], ['numbers', /^\/api\/number-templates$/],
    ['maintenance', /^\/api\/(inventory\/maintenance|vendors)(\/|$)/], ['email', /^\/api\/mail\//], ['lookup', /^\/api\/(barcode-lookup$|metadata(\/|$))/],
];
/** Routes of a module that answer while it is off, and why. */
export const ALWAYS: Readonly<Record<string, string>> = {
    'POST /api/inventory/kit/checkin': 'a kit that is out must come back',
    'GET /api/inventory/kit/reconcile/meta/{kitCheckoutId:int}': 'the check-in window asks it first: "off"',
    'GET /api/inventory/kit/reconcile/pending': 'the check-in window asks it first: an empty list',
};
/** The module that switches the route off, null: none does. */
export function moduleOf({ method, pattern, module }: Pick<RouteEntry, 'method' | 'pattern' | 'module'>): string | null {
    if (module !== undefined) return module;
    return `${method} ${pattern}` in ALWAYS ? null : OWNED.find(([, at]) => at.test(pattern))?.[0] ?? null;
}

/** The module of a handler of a page; those of the Reports page are off with it too. */
export const HANDLER_MODULES: Readonly<Record<string, string>> = {
    ExportJobsCsv: 'jobs', AddNumberTemplate: 'numbers', EditNumberTemplate: 'numbers', DeleteNumberTemplate: 'numbers',
    SaveCostSettings: 'cost', SaveForecastSettings: 'forecast', SaveKitsSettings: 'kits',
};
/** The tabs of the Settings page that come with a module. */
const SETTINGS_TABS: Readonly<Record<string, string>> = { numbers: 'numbers', vendors: 'maintenance' };

/** A path for a pattern: ids that exist in the seed. A new parameter needs a value here. */
const VALUES: Readonly<Record<string, string>> = {
    '/i18n/{code}.js': '/i18n/de.js', '/language/{code}': '/language/de', '/guide/{**path}': '/guide/theme.css', '/api/docs/{**file}': '/api/docs/index.html',
    '/api/inventory/kit/status/{id:int}': '/api/inventory/kit/status/3', '/api/inventory/kit/{id:int}/components': '/api/inventory/kit/3/components',
    '/api/inventory/kit/reconcile/meta/{kitCheckoutId:int}': '/api/inventory/kit/reconcile/meta/1',
    '/api/v1/consumables/by-sku/{sku}': '/api/v1/consumables/by-sku/TIES', '/api/scan/move/{requestId}': '/api/scan/move/b3c1f0de-0000-4000-8000-000000000001',
};
/** An address of its own for a GET route: item 1 is a consumable, 2 a tool, 3 a kit; client, vendor and the others are 1. */
export const pathOf = (pattern: string): string => VALUES[pattern] ?? pattern.replace(/\{(?:id|itemId):int\}/g, '1');

/** A text every secret of the seed holds, but the key of the Public API and the sign-in of the run (secretsOf). */
const SECRET = 'S3CR3T-of-the-matrix';
/** The key of the Public API the seed knows. */
export const API_KEY = `inv_${'matrix'.padEnd(43, 'x')}`;
/** What no answer and no log line may hold: the secrets of the seed, that key and the token of the sign-in, both also as they are stored. */
export const secretsOf = (token: string): readonly string[] => [SECRET, API_KEY, hashKey(API_KEY), token, sessionId(token)];

/** Something in every table a page or a module shows, and a secret wherever one is stored. */
export function matrixDb(t: { after(fn: () => void): void }): Seed {
    const seed = reportDb(t);
    const { add, file } = seed;
    const ago = (days: number): string => at(NOW - days * DAY);
    const category = add('Categories', { Name: 'Tools', Color: '#dc3545' }), tag = add('Tags', { Name: 'New' });
    add('Locations', { Name: 'Shelf' });
    const client = add('Clients', { Number: 'C-1', FirstName: 'Ada', LastName: 'Example' }), vendor = add('Vendors', { Name: 'Acme' });
    const ties = add('InventoryItems', {
        Name: 'Ties', SKU: 'TIES', Quantity: 3, MinimumQuantity: 5, Location: 'Shelf', CategoryId: category, IsPublic: 1, ExpiryDate: ago(-10),
    });
    const drill = add('InventoryItems', reusable('Drill', { SKU: 'DRILL', Quantity: 5, CheckedOutCount: 2, LostCount: 1, OutForMaintenanceCount: 1, Location: 'Shelf' }));
    const kit = add('InventoryItems', { Name: 'Kit', SKU: 'KIT', Quantity: 1, ItemType: KIT });
    add('InventoryItemTags', { InventoryItemId: ties, TagId: tag });
    add('KitComponents', { KitItemId: kit, ComponentItemId: ties, Quantity: 2 });
    add('KitComponents', { KitItemId: kit, ComponentItemId: drill, Quantity: 1 });
    // One kit that waits for its reconciliation, one that is still out
    const back = add('KitCheckouts', { KitItemId: kit, CheckedOutAt: ago(9), CheckedInAt: ago(8), NeedsReconciliation: 1, ClientId: client, JobNumber: 'J-1' });
    add('KitConsumableAllocations', { KitCheckoutId: back, ConsumableItemId: ties, AllocatedQuantity: 2 });
    add('KitCheckouts', { KitItemId: kit, CheckedOutAt: ago(3), ClientId: client });
    add('CheckoutRecords', { InventoryItemId: drill, CheckedOutAt: ago(5), ClientId: client, JobNumber: 'J-1' });
    add('CheckoutRecords', { InventoryItemId: drill, CheckedOutAt: ago(50), IsLost: 1 });
    add('StockMovements', { InventoryItemId: ties, Timestamp: ago(4), Quantity: 2, JobNumber: 'J-1', ClientId: client });
    add('MaintenanceSchedules', { InventoryItemId: drill, LastMaintainedDate: ago(400), IntervalValue: 1 });
    add('MaintenanceVisits', { InventoryItemId: drill, VendorId: vendor, OutForMaintenanceAt: ago(2) });
    add('ActivityLogs', { Timestamp: ago(1) });
    const made = ago(100);
    sql(file, 'INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, ?, ?, 36, ?)', drill, '99.5', made, made);
    sql(file, "INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, Pictograms, FetchedAt) VALUES (?, 'PubChem', 'Acetone', 'Flammable', ?)", ties, made);
    sql(file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES ('4000000000006', 'openlibrary', 'Book', ?)", made);
    sql(file, "INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt) VALUES ('http://127.0.0.1:9/hook', '*', ?, 1, ?)", `${SECRET}-hook`, made);
    for (const kind of [0, 1]) sql(file, "INSERT INTO NumberTemplates (Kind, Prefix, NextNumber, Digits) VALUES (?, 'N-', 1, 4)", kind);
    addKey(file, 'matrix');
    sql(file, 'UPDATE Users SET PasswordHash = ?, SecurityStamp = ?', `${SECRET}-hash`, `${SECRET}-stamp`);
    sql(file, 'INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt) VALUES (1, ?, ?, ?)', `${SECRET}-reset`, ago(-1), made);
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', KNOWN_SECRET_KEY, `${SECRET}-known`);
    for (const [key, value] of Object.entries({
        'module.kits.reconcile': 'true', 'public.view.enabled': 'true',
        'ntfy.server': 'http://127.0.0.1:9', 'ntfy.topic': 'stock', 'ntfy.token': `${SECRET}-ntfy`,
        'module.email.smtpHost': '127.0.0.1', 'module.email.smtpPort': '9', 'module.email.smtpSecurity': 'starttls', 'module.email.smtpUser': 'mailer',
        'module.email.smtpPassword': `${SECRET}-mail`, 'module.email.fromAddress': 'stock@example.test',
        'https.cert.password': `${SECRET}-cert`, 'tunnel.token': `${SECRET}-tunnel`,
        [PRIVATE_KEY]: `${SECRET}-ssh`, [PUBLIC_KEY]: 'ssh-rsa AAAA-of-the-matrix InventoryStore',
    })) setting(file, key, value);
    return seed;
}

export interface Address { readonly method: 'GET' | 'POST'; readonly target: string }

const unescaped = (value: string): string => value.replace(/&amp;/g, '&').replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"');

/**
 * Every address of this server in a page: the value of any attribute that is one, a form's with its method, and those in the
 * scripts written into an attribute (onclick) or, as JSON, into the page.
 */
export function addressesIn(page: string): Address[] {
    const found: Address[] = [];
    for (const [, tag, attributes] of page.matchAll(/<([a-z][a-z0-9]*)((?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/gi)) {
        const all = [...attributes!.matchAll(/([^\s"'=]+)\s*=\s*"([^"]*)"/g)].map(([, name, value]) => [name!.toLowerCase(), unescaped(value!)] as const);
        const post = all.some(([name, value]) => (name === 'method' || name === 'formmethod') && value.toLowerCase() === 'post');
        for (const [name, value] of all) {
            const method = post && (name === 'action' || name === 'formaction') ? 'POST' : 'GET';
            if (/^\/(?!\/)/.test(value)) found.push({ method, target: value });
            else if (name.startsWith('on')) for (const m of value.matchAll(/['"`](\/[A-Za-z][^'"`]*)['"`]/g)) found.push({ method: 'GET', target: m[1]! });
        }
        if (tag!.toLowerCase() === 'form' && post && !all.some(([name]) => name === 'action')) found.push({ method: 'POST', target: '' });
    }
    for (const [, json] of page.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g))
        for (const m of json!.matchAll(/"(\/[A-Za-z][^"\\]*)"/g)) found.push({ method: 'GET', target: m[1]! });
    return found;
}

const match = matcher(ROUTES);

/** What is wrong with an address of a page while these modules are on; null: it leads somewhere. */
export function deadEnd({ method, target }: Address, page: string, modules: ModuleMap): string | null {
    const url = new URL(target, `http://node${page}`);
    if (method === 'GET' && existsSync(join(REPOSITORY_WEBROOT, decodeOnce(url.pathname))) && url.pathname !== '/') return null;
    const found = match(method, url.pathname);
    if (found.kind !== 'route') return 'no route and no file';
    const { entry } = found;
    const off = (key: string | null | undefined): string | null => (key != null && modules[key] !== true ? `the module ${key} is off` : null);
    const handler = url.searchParams.get('handler'), tab = url.searchParams.get('tab');
    if (handler !== null && !entry.handlers?.includes(handler)) return `no handler ${handler}`;
    if (entry.pattern === '/Reports' && tab !== null) {
        const wanted = REPORT_TABS.find(({ name }) => name === tab);
        if (wanted === undefined) return `no report ${tab}`;
        if (!wanted.shown({ roles: ['Admin'], modules, reconcile: true })) return `the report ${tab} is off`;
    }
    return off(moduleOf(entry)) ?? off(HANDLER_MODULES[handler ?? '']) ?? (entry.pattern === '/Settings' ? off(SETTINGS_TABS[tab ?? '']) ?? off(url.searchParams.get('section')) : null);
}
