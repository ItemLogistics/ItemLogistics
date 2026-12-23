// The import of items from a CSV file (#65 step 10i; ImportFromCsvAsync of the .NET app's InventoryService). The first line is
// the header and is not read; the columns go by their place:
//   Type, Name, Quantity, MinimumQuantity, SKU, Location, Category, ExpiryDate, Description, ScanWarning, Tags
// Commas or semicolons separate them (lib/item-csv.ts); no column needs a decimal comma, both quantities are whole numbers.
// A row with a problem is left out and named with its line. The rest is saved in one stock change, or nothing is: an error
// nobody expected in row 700 must not leave 699 items that a second try would make twice.
//
// Two parts, because Node answers nothing else during a stock change, not even the check of a sign-in: readImport checks
// what needs no database, with the event loop free in between; bookImport does the rest under the write lock. The limits
// (MAX_ROWS and MAX_TAGS here, the size in import-route.ts) keep that short.
//
// A quotation mark in the wrong place refuses the whole file (lib/item-csv.ts): it can swallow the rows behind it.
import { parseDateInput } from '../../lib/date-input.ts';
import { equalsIgnoreCase, isBlank, trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { turn } from '../../lib/event-loop.ts';
import { BadQuote, itemCsvForm, itemCsvRecords, type ItemCsvRecord, type Separator } from '../../lib/item-csv.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { checkNew, insertNew, type NewItem } from '../../stock/item-write.ts';
import { CONSUMABLE, REUSABLE } from '../../stock/items.ts';
import { Names } from '../../stock/names.ts';
import type { Translate, TranslatePlural } from '../texts/catalog.ts';

/** The rows with something in them, without the header. */
export const MAX_ROWS = 5_000;
/** The tags of all rows together: each is a row to write too, and 2 MB have room for several hundred thousand. */
export const MAX_TAGS = 15_000;
const ROWS_PER_TURN = 500;
/** The errors an answer names. */
const NAMED = 5;
/** The most characters of a cell in an error, and of an error. */
const CELL = 40, ERROR = 200;
/** The script puts the result into an address, and the web server takes a request line of 8 KB. */
const RESULT = 4_000;

export interface RowError {
    readonly line: number;
    readonly text: string;
}

/** A row nothing is wrong with, as far as the file tells; its category is known by name only. */
interface Row {
    readonly line: number;
    readonly category: string | null;
    readonly item: Omit<NewItem, 'categoryId' | 'newCategory' | 'templateId'>;
}

export interface ImportFile {
    readonly rows: readonly Row[];
    readonly errors: readonly RowError[];
    /** The SKUs of all rows in upper case, refused ones too: a number given to a row must not be one of a later row. */
    readonly skus: ReadonlySet<string>;
}

/** The start of a text in one line, at most this many characters (never half of one), with "…" where it was cut. */
function short(text: string, max: number): string {
    // Two units a character are always enough to see that it is longer, so a cell of 2 MB is not taken apart
    const start = [...text.replace(/[\r\n]+/g, ' ').slice(0, 2 * max + 2)];
    return start.length > max ? `${start.slice(0, max).join('')}…` : start.join('');
}

// The export puts an apostrophe before a cell a spreadsheet would run, or that would read like one with it (reports/csv.ts)
const cellText = (cell: string): string => trimNet(cell.replace(/^'(?='*[=+\-@\t\r\n＝＋－＠])/, ''));

const isType = (text: string): boolean => ['Consumable', 'Reusable', 'Kit'].some((type) => equalsIgnoreCase(type, trimNet(text.replaceAll('"', ''))));

/** Whether a cell holds rows: a mark was left out, and one further down closed the cell. Every good row begins with its type. */
const swallowed = (cell: string, separator: Separator): boolean => /[\r\n]/.test(cell) && cell.split(/\r\n|\r|\n/).slice(1).some((line) =>
    line.includes(separator) && isType(line.slice(0, line.indexOf(separator))));

/**
 * The same for the first cell of the header. A mark missing there hides the separators from itemCsvForm, which then may take
 * the wrong one: either counts if it stands in the cell's first line, or if the header has no other cell. With one in the
 * first line, a last line that is only a type counts too: the mark that closed the cell stood right behind the type.
 * A good header with a comma or a semicolon in the first line of this cell and a type below looks the same and is refused
 * too: better that than a row lost without a word.
 */
function swallowedByHeader([cell = '', ...others]: readonly string[]): boolean {
    const [first = '', ...below] = cell.split(/\r\n|\r|\n/);
    return ([',', ';'] as const).some((separator) => (others.length === 0 || first.includes(separator)) && swallowed(cell, separator))
        || (/[,;]/.test(first) && isType(below.at(-1) ?? ''));
}

/** The row of a record, or what is wrong with it. */
function rowOf({ line }: ItemCsvRecord, cells: readonly string[], t: Translate): Row | string {
    const at = (column: number): string => cells[column] ?? '';
    const type = at(0), name = at(1), expiry = at(7);
    if (cells.length < 2) return t('Row {0}: too few columns.', line);
    if (name === '') return t('Row {0}: Name is required.', line);
    if (equalsIgnoreCase(type, 'Kit')) return t("Row {0}: Kits can't be imported from CSV; build them in the app.", line);
    const reusable = equalsIgnoreCase(type, 'Reusable');
    if (!reusable && !equalsIgnoreCase(type, 'Consumable'))
        return t("Row {0}: Type must be 'Reusable' or 'Consumable' (got '{1}').", line, short(type, CELL));
    const quantity = tryParseInt(cells[2] ?? '0');
    if (quantity === null || quantity < 0) return t('Row {0}: Quantity must be a non-negative integer.', line);
    if (expiry !== '' && parseDateInput(expiry) === null)
        return t("Row {0}: ExpiryDate must look like 2026-12-31 (got '{1}').", line, short(expiry, CELL));
    return {
        line, category: at(6) || null,
        item: {
            name, quantity, minimum: tryParseInt(at(3)) ?? 0, type: reusable ? REUSABLE : CONSUMABLE, sku: at(4) || null, location: at(5) || null,
            locationRequired: false, metadataId: null, expiry: expiry || null, description: at(8) || null, scanWarning: at(9) || null,
            tags: at(10).split(/[;,]/).map(trimNet).filter((tag) => tag !== ''), allowPartial: false,
        },
    };
}

/** The rows of a file, checked as far as that needs no database. Refused: the whole file, for its quotation marks, its rows or its tags. */
export async function readImport(text: string, t: Translate): Promise<ImportFile> {
    const rows: Row[] = [], errors: RowError[] = [], skus = new Set<string>();
    let records = 0, filled = 0, tags = 0;
    try {
        const form = itemCsvForm(text);
        for (const record of itemCsvRecords(text, form)) {
            if (record.cells.some((cell) => swallowed(cell, form.separator)) || (records === 0 && swallowedByHeader(record.cells)))
                throw new BadQuote(record.line);
            if (++records % ROWS_PER_TURN === 0) await turn();
            if (records === 1 || record.cells.length === 0) continue;
            if (++filled > MAX_ROWS) throw new Refused(t('The file has more than {0} rows. Split it into several files.', MAX_ROWS));
            const cells = record.cells.map(cellText), row = rowOf(record, cells, t);
            if (!isBlank(cells[4])) skus.add(upperOrdinal(cells[4]!));
            if (typeof row === 'string') errors.push({ line: record.line, text: row });
            else {
                tags += row.item.tags.length;
                if (tags > MAX_TAGS) throw new Refused(t('The rows of the file have more than {0} tags in total. Split it into several files.', MAX_TAGS));
                rows.push(row);
            }
        }
    } catch (error) {
        if (!(error instanceof BadQuote)) throw error;
        throw new Refused(t('Row {0}: A quotation mark is missing or in the wrong place. Nothing was imported.', error.line));
    }
    return { rows, errors, skus };
}

/**
 * Saves the rows of a file in the caller's stock change, in their order; a row the database refuses (its category needs a
 * location) is left out. giveNumbers: a row without a SKU gets the next number of its category's template.
 */
export function bookImport(change: StockChange, file: ImportFile, giveNumbers: boolean): { imported: number; errors: RowError[] } {
    const names = new Names(change.db), errors: RowError[] = [];
    for (const { line, category, item } of file.rows) {
        const known = category === null ? null : names.categoryNamed(category);
        try {
            // Nothing is written before the row is known to be good, so a refused one leaves no category behind either
            const checked = checkNew(change, {
                ...item, categoryId: known?.id ?? null, templateId: giveNumbers ? known?.templateId ?? null : null,
                ...(known === null && category !== null ? { newCategory: category } : {}),
            }, names);
            insertNew(change, checked, names, file.skus);
        } catch (error) {
            if (!(error instanceof Refused)) throw error;
            errors.push({ line, text: change.t('Row {0}: {1}', line, error.message) });
        }
    }
    return { imported: file.rows.length - errors.length, errors };
}

/** What the list shows after an import (?importResult=): how many rows were saved, and the first errors in the order of the file. */
export function resultText(imported: number, errors: readonly RowError[], t: Translate, tn: TranslatePlural): string {
    if (errors.length === 0) return `ok:${tn(imported, '{0} item imported successfully.', '{0} items imported successfully.')}`;
    let result = `warn:${t('{0} imported, {1} failed.', imported, errors.length)}`;
    const named = [...errors].sort((a, b) => a.line - b.line).slice(0, NAMED);
    for (const [i, { text }] of named.entries()) {
        const longer = `${result}${i === 0 ? ' ' : ' | '}${short(text, ERROR)}`;
        if (encodeURIComponent(longer).length >= RESULT) break;
        result = longer;
    }
    return result;
}
