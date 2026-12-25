// The three barcode sources of the product lookup (#65 step 7f), ported from the .NET app's BarcodeMetadataFetcher:
// Open Library (ISBNs only: barcodes that start with 978 or 979), UPC Item DB and Open Food Facts (with its fields
// filter), each asked by a GET of lib/outbound/get.ts with the User-Agent "ItemLogistics/1.0 (barcode-lookup)".
//
// An answer is read as System.Text.Json's JsonElement read it there, and taken whole or dropped whole: whatever made
// .NET throw into its catch drops the source ('unreadable'): an answer that is no JSON or nests deeper than 64, a
// property read on a value that is no object, a length read on a value that is no array, a string read on a value that
// is neither a string nor null (or a string that is no valid UTF-16), an int read on a number that is not a whole
// number within 32 bits ("312.0" too, so the reviver keeps each number's lexeme). A 2xx with a product is 'found',
// any other answer without one 'miss' (4xx too, as Open Food Facts answers an unknown product with 404); no answer is
// 'failed' with get.ts's reason. A product needs a name that is not blank.
//
// Changed on purpose (#65 decision 29): the barcode is sent escaped as Uri.EscapeDataString escapes it (.NET put it in
// as it was, so "../", "?" or "&" changed the path or the query at the source); a barcode longer than 128 characters,
// or exactly "." or "..", is not sent at all (a dot segment would move the path). An image address is kept only when
// it is an absolute http or https URL whose host is a DNS name of two labels or more that is no local name, so a
// crowd-edited value cannot make the staff's browsers load a device inside the network.
import { isIP } from 'node:net';
import { escapeDataString, isBlank } from '../../lib/dotnet-case.ts';
import type { Failure, Lookups, Reviver } from '../../lib/outbound/get.ts';
import { userAgent } from '../../lib/outbound/http.ts';

export type BarcodeService = 'openlibrary' | 'upcitemdb' | 'openfoodfacts';
export const BARCODE_SERVICES: readonly BarcodeService[] = ['openlibrary', 'upcitemdb', 'openfoodfacts'];
const BARCODE_UA = userAgent('barcode-lookup');
export const MAX_QUERY = 128;
const MAX_DEPTH = 64;

/** A product as a source gave it: the columns of ProductMetadata but its key and time. */
export interface Product {
    readonly source: BarcodeService;
    readonly name: string;
    readonly description: string | null;
    readonly imageUrl: string | null;
    readonly brand: string | null;
    readonly category: string | null;
    readonly size: string | null;
    readonly weight: string | null;
}

export type Asked =
    | { readonly kind: 'found'; readonly product: Product }
    | { readonly kind: 'miss' }
    | { readonly kind: 'unreadable' }
    | { readonly kind: 'failed'; readonly failure: Failure };

/** Failures where the service answered, just not with data (a refresh says "No data returned from the source."). */
export const ANSWERED: ReadonlySet<Failure> = new Set(['status', 'too-big', 'redirect', 'invalid-url']);
/** Whether a source gave no answer for a connection reason: unreachable, a timeout, the budget, or the down state. */
export const connectionFailed = (a: Asked): boolean => a.kind === 'failed' && !ANSWERED.has(a.failure);

/** Whether a barcode may be sent at all. */
export const sendable = (barcode: string): boolean => barcode.length <= MAX_QUERY && barcode !== '.' && barcode !== '..';

/** Whether a source is asked for a barcode: Open Library knows ISBNs only. */
export const asks = (service: BarcodeService, barcode: string): boolean =>
    sendable(barcode) && (service !== 'openlibrary' || barcode.startsWith('978') || barcode.startsWith('979'));

/** The source of a stored row: its Source compared ignoring case (the seed of the contract has "OpenFoodFacts"). */
export const serviceOf = (source: string): BarcodeService | undefined => BARCODE_SERVICES.find((s) => s === source.toLowerCase());

const PATHS: Readonly<Record<BarcodeService, (code: string) => string>> = {
    openlibrary: (code) => `/api/books?bibkeys=ISBN:${code}&format=json&jscmd=data`,
    upcitemdb: (code) => `/prod/trial/lookup?upc=${code}`,
    openfoodfacts: (code) => `/api/v2/product/${code}?fields=product_name,brands,categories_tags,image_url,ingredients_text,quantity`,
};

/** A JSON number with the text it had. */
export class Num {
    readonly value: number;
    readonly lexeme: string;
    constructor(value: number, lexeme: string) {
        this.value = value;
        this.lexeme = lexeme;
    }
}
export const reviver: Reviver = (_key, value, context) => (typeof value === 'number' ? new Num(value, context.source ?? String(value)) : value);

/** What made .NET throw into its catch: the source is dropped. */
export class Drop extends Error {}

type Obj = Record<string, unknown>;
export const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Num);

/** TryGetProperty: the value, or undefined without it; throws on a value that is no object. */
export function prop(element: unknown, name: string): unknown {
    if (!isObject(element)) throw new Drop();
    return Object.hasOwn(element, name) ? element[name] : undefined;
}

/** GetString: a string or null. */
export function str(value: unknown): string | null {
    if (value === null) return null;
    if (typeof value === 'string' && value.isWellFormed()) return value;
    throw new Drop();
}

/** TryGetProperty(name) ? GetString() : null. */
const field = (element: unknown, name: string): string | null => {
    const value = prop(element, name);
    return value === undefined ? null : str(value);
};

/** GetArrayLength. */
function items(value: unknown): unknown[] {
    if (!Array.isArray(value)) throw new Drop();
    return value;
}

/** GetInt32. */
function int32(value: unknown): number {
    if (!(value instanceof Num) || !/^-?[0-9]+$/.test(value.lexeme) || value.value < -2_147_483_648 || value.value > 2_147_483_647) throw new Drop();
    return value.value + 0;
}

/** The first element's name (TryGetProperty(array) && GetArrayLength() > 0 && [0].TryGetProperty("name")), else null. */
function firstName(element: unknown, array: string): string | null {
    const list = prop(element, array);
    if (list === undefined || items(list).length === 0) return null;
    return field((list as unknown[])[0], 'name');
}

/** Whether a value nests deeper than JsonDocument's 64 levels (stops looking past the limit). */
export function tooDeep(value: unknown, level = 1): boolean {
    const inner = Array.isArray(value) ? value : isObject(value) ? Object.values(value) : null;
    if (inner === null) return false;
    return level > MAX_DEPTH || inner.some((v) => tooDeep(v, level + 1));
}

// Names that only resolve inside a network: the reserved ones, the private suffixes of update/cert-ca.ts, and the
// routers' own names (AVM's fritz.box, Telekom's speedport.ip)
const LOCAL = /(^|\.)(localhost|local|lan|internal|home\.arpa|localdomain|home|intranet|corp|private|ip|fritz\.box)$/;

/** An image address with a public-looking host as it was; null for any other. */
export function publicImage(address: string | null): string | null {
    if (address === null) return null;
    let url: URL;
    try {
        url = new URL(address);
    } catch {
        return null;
    }
    const host = url.hostname.replace(/\.$/, '');
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || host.startsWith('[') || isIP(host) !== 0) return null;
    return host.split('.').length >= 2 && !host.split('.').includes('') && !LOCAL.test(host) ? address : null;
}

function openLibrary(json: unknown, barcode: string): Omit<Product, 'source'> | null {
    const book = prop(json, `ISBN:${barcode}`);
    if (book === undefined) return null;
    const name = field(book, 'title');
    let description: string | null = null;
    const d = prop(book, 'description');
    if (d !== undefined) description = typeof d === 'string' ? str(d) : field(d, 'value');
    let imageUrl: string | null = null;
    const cover = prop(book, 'cover');
    if (cover !== undefined) imageUrl = prop(cover, 'large') !== undefined ? field(cover, 'large') : field(cover, 'medium');
    const brand = firstName(book, 'publishers');
    const category = firstName(book, 'subjects');
    const pages = prop(book, 'number_of_pages');
    const size = pages instanceof Num ? `${int32(pages)} pages` : null;
    const weight = field(book, 'weight');
    return isBlank(name) ? null : { name: name!, description, imageUrl, brand, category, size, weight };
}

function upcItemDb(json: unknown): Omit<Product, 'source'> | null {
    const list = prop(json, 'items');
    if (list === undefined || items(list).length === 0) return null;
    const item = (list as unknown[])[0];
    const name = field(item, 'title');
    const description = field(item, 'description');
    const brand = field(item, 'brand');
    const category = field(item, 'category');
    const size = field(item, 'size');
    const weight = field(item, 'weight');
    const images = prop(item, 'images');
    const imageUrl = images !== undefined && items(images).length > 0 ? str((images as unknown[])[0]) : null;
    return isBlank(name) ? null : { name: name!, description, imageUrl, brand, category, size, weight };
}

function openFoodFacts(json: unknown): Omit<Product, 'source'> | null {
    const status = prop(json, 'status');
    if (status === undefined || int32(status) !== 1) return null;
    const product = prop(json, 'product');
    if (product === undefined) return null;
    const name = field(product, 'product_name');
    const brand = field(product, 'brands');
    const imageUrl = field(product, 'image_url');
    const description = field(product, 'ingredients_text');
    const size = field(product, 'quantity');
    let category: string | null = null;
    const tags = prop(product, 'categories_tags');
    if (tags !== undefined && items(tags).length > 0) category = str((tags as unknown[])[0])?.replace(/en:/gi, '') ?? null;
    return isBlank(name) ? null : { name: name!, description, imageUrl, brand, category, size, weight: null };
}

/** Reads a source's JSON: the product, null for none, or Drop. */
export function readAnswer(service: BarcodeService, json: unknown, barcode: string): Product | null {
    if (tooDeep(json)) throw new Drop();
    const read = service === 'openlibrary' ? openLibrary(json, barcode) : service === 'upcitemdb' ? upcItemDb(json) : openFoodFacts(json);
    return read === null ? null : { source: service, ...read, imageUrl: publicImage(read.imageUrl) };
}

/** Asks one source for a barcode it asks for (asks()); never rejects. */
export async function ask(lookups: Lookups, service: BarcodeService, barcode: string, signal: AbortSignal, probe = false): Promise<Asked> {
    const got = await lookups.get(service, PATHS[service](escapeDataString(barcode)), signal, { headers: { 'User-Agent': BARCODE_UA }, probe, reviver });
    if (!got.answered) return { kind: 'failed', failure: got.failure };
    if (got.status < 200 || got.status > 299) return { kind: 'miss' };
    if (got.json === undefined) return { kind: 'unreadable' };
    try {
        const product = readAnswer(service, got.json, barcode);
        return product === null ? { kind: 'miss' } : { kind: 'found', product };
    } catch (error) {
        if (error instanceof Drop) return { kind: 'unreadable' };
        throw error;
    }
}
