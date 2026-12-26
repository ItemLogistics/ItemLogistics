// The import of items from a CSV file (#65 step 10i; ImportFromCsvAsync of the .NET app's InventoryService). The first line is
// the header; the columns go by their place, or by their names when these say another order (import-columns.ts):
//   Type, Name, Quantity, MinimumQuantity, SKU, Location, Category, ExpiryDate, Description, ScanWarning, Tags, SerialNumbers
// Commas or semicolons separate them (lib/item-csv.ts); no column needs a decimal comma, both quantities are whole numbers.
// A row with a problem is left out and named with its line. The rest is saved in one stock change, or nothing is: an error
// nobody expected in row 700 must not leave 699 items that a second try would make twice.
//
// Two parts, because Node answers nothing else during a stock change, not even the check of a sign-in: readImport checks
// what needs no database, with the event loop free in between; bookImport does the rest under the write lock. The limits
// (MAX_ROWS, MAX_TAGS and MAX_SERIALS here, the size in import-route.ts) keep that short.
//
// A quotation mark in the wrong place refuses the whole file (lib/item-csv.ts): it can swallow the rows behind it.
import { short } from '../../lib/csv-columns.ts';
import { parseDateInput } from '../../lib/date-input.ts';
import { equalsIgnoreCase, isBlank, toLowerNet, trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { turn } from '../../lib/event-loop.ts';
import { BadQuote, itemCsvForm, itemCsvRecords, type ItemCsvRecord, type Separator } from '../../lib/item-csv.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { codeForms } from '../../stock/code-forms.ts';
import { checkNew, insertNew, type NewItem } from '../../stock/item-write.ts';
import { CONSUMABLE, REUSABLE, type ItemType } from '../../stock/items.ts';
import { Names } from '../../stock/names.ts';
import { NewRows, writeRows } from '../../stock/new-rows.ts';
import type { Translate, TranslatePlural } from '../texts/catalog.ts';
import { columnNotes, itemColumns, MINIMUM, SERIALS, type ItemColumns } from './import-columns.ts';
import { behindNames, serialsIn, wrongSerials } from './import-serials.ts';

/** The rows with something in them, without the header. */
export const MAX_ROWS = 5_000;
/** The tags of all rows together: each is a row to write too, and 2 MB have room for several hundred thousand. */
export const MAX_TAGS = 15_000;
/** The serial numbers of all rows together, for the same reason. */
export const MAX_SERIALS = 15_000;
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
    /** Of its pieces, in the order of the file */
    readonly serials: readonly string[];
}

export interface ImportFile {
    readonly rows: readonly Row[];
    readonly errors: readonly RowError[];
    /** The SKUs and serial numbers of all rows in upper case, refused ones too: a number given to a row must not be one of them. */
    readonly numbers: ReadonlySet<string>;
    readonly columns: Pick<ItemColumns, 'unused' | 'byPlace'>;
}

// The export puts an apostrophe before a cell a spreadsheet would run, or that would read like one with it (reports/csv.ts)
const cellText = (cell: string): string => trimNet(cell.replace(/^'(?='*[=+\-@\t\r\n＝＋－＠])/, ''));

/** The kinds an import takes, by the names of the file format and as the German pages call them. */
const KINDS = new Map<string, ItemType>([['consumable', CONSUMABLE], ['verbrauch', CONSUMABLE], ['reusable', REUSABLE], ['mehrweg', REUSABLE]]);
const kindOf = (text: string): ItemType | undefined => KINDS.get(toLowerNet(text));
const isType = (text: string): boolean => { const type = trimNet(text.replaceAll('"', '')); return kindOf(type) !== undefined || equalsIgnoreCase(type, 'Kit'); };

/** Whether a cell holds rows: a mark was left out, and one further down closed the cell. Every good row has its type at this place. */
const swallowed = (cell: string, separator: Separator, type = 0): boolean => /[\r\n]/.test(cell) && cell.split(/\r\n|\r|\n/).slice(1).some((line) =>
    line.includes(separator) && isType(line.split(separator, type + 1)[type] ?? ''));

/**
 * The same for a record of a file whose type is not the first column: the mark that closed the cell can stand before the
 * type of the last row too. That type is then in the first line of the cell (the row the cell began in), or, when the cell
 * is behind the type column, in one of the next cells, and the record has more cells than the header (width).
 */
function swallowedRow(cells: readonly string[], separator: Separator, type: number, width: number): boolean {
    // From the last cell on, with the place of the next type behind the cell: a row can have hundreds of thousands of cells
    for (let i = cells.length - 1, next = Infinity; i >= 0; i--) {
        const cell = cells[i]!;
        if (/[\r\n]/.test(cell)) {
            if (swallowed(cell, separator, type)) return true;
            if (i > type) {
                if (next <= i + type) return true;
            } else {
                const first = cell.split(/[\r\n]/, 1)[0]!;
                if (first.includes(separator) && isType(first.split(separator, type - i + 1)[type - i] ?? '')) return true;
            }
        }
        if (cells.length > width && isType(cell)) next = i;
    }
    return false;
}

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

/** The row of a record, or what is wrong with it. cells: in the order of the columns, undefined for a column the file has not; serials: those in its cell. */
function rowOf({ line, cells: written }: ItemCsvRecord, cells: readonly (string | undefined)[], serials: readonly string[], t: Translate): Row | string {
    const at = (column: number): string => cells[column] ?? '';
    const type = at(0), name = at(1), expiry = at(7);
    if (written.length < 2) return t('Row {0}: too few columns.', line);
    if (name === '') return t('Row {0}: Name is required.', line);
    if (equalsIgnoreCase(type, 'Kit')) return t("Row {0}: Kits can't be imported from CSV; build them in the app.", line);
    const kind = kindOf(type);
    if (kind === undefined)
        return t("Row {0}: Type must be 'Reusable' or 'Consumable' (got '{1}').", line, short(type, CELL));
    const quantity = tryParseInt(cells[2] ?? '0');
    if (quantity === null || quantity < 0) return t('Row {0}: Quantity must be a non-negative integer.', line);
    if (expiry !== '' && parseDateInput(expiry) === null)
        return t("Row {0}: ExpiryDate must look like 2026-12-31 (got '{1}').", line, short(expiry, CELL));
    const wrong = serials.length === 0 ? null : wrongSerials(line, serials, { type: kind, quantity, sku: at(4) || null }, t);
    if (wrong !== null) return wrong;
    return {
        line, category: at(6) || null, serials,
        item: {
            name, quantity, minimum: tryParseInt(at(3)) ?? 0, type: kind, sku: at(4) || null, location: at(5) || null,
            locationRequired: false, metadataId: null, expiry: expiry || null, description: at(8) || null, scanWarning: at(9) || null,
            tags: at(10).split(/[;,]/).map(trimNet).filter((tag) => tag !== ''), allowPartial: false,
        },
    };
}

/** The rows of a file, checked as far as that needs no database. Refused: the whole file, for its quotation marks, its rows, its tags or its serial numbers. */
export async function readImport(text: string, t: Translate): Promise<ImportFile> {
    const rows: Row[] = [], errors: RowError[] = [], numbers = new Set<string>();
    let records = 0, filled = 0, tags = 0, pieces = 0, width = 0, columns = itemColumns([]), minimum = false, beyond = 0;
    try {
        const form = itemCsvForm(text);
        for (const record of itemCsvRecords(text, form)) {
            if (record.cells.some((cell) => swallowed(cell, form.separator)) || (records === 0 && swallowedByHeader(record.cells)))
                throw new BadQuote(record.line);
            if (records === 0) [columns, width, beyond] = [itemColumns(record.cells), record.cells.length, behindNames(record.cells)];
            const type = columns.order[0]!;
            if (type > 0 && swallowedRow(record.cells, form.separator, type, records === 0 ? 0 : width)) throw new BadQuote(record.line);
            if (++records % ROWS_PER_TURN === 0) await turn();
            if (records === 1 || record.cells.length === 0) continue;
            if (++filled > MAX_ROWS) throw new Refused(t('The file has more than {0} rows. Split it into several files.', MAX_ROWS));
            const inFile = record.cells.map(cellText), cells = columns.order.map((i) => inFile[i]), serials = serialsIn(cells[SERIALS]);
            const row = serials.length > 0 && inFile.slice(beyond).some((cell) => cell !== '')
                ? t('Row {0}: Something stands behind the last column. Several serial numbers in one cell need quotation marks.', record.line)
                : rowOf(record, cells, serials, t);
            minimum ||= tryParseInt(cells[MINIMUM] ?? '') !== null;
            if (!isBlank(cells[4])) numbers.add(upperOrdinal(cells[4]!));
            for (const form of serials.flatMap(codeForms)) numbers.add(upperOrdinal(form));
            if (typeof row === 'string') errors.push({ line: record.line, text: row });
            else {
                tags += row.item.tags.length;
                if (tags > MAX_TAGS) throw new Refused(t('The rows of the file have more than {0} tags in total. Split it into several files.', MAX_TAGS));
                pieces += serials.length;
                if (pieces > MAX_SERIALS)
                    throw new Refused(t('The rows of the file have more than {0} serial numbers in total. Split it into several files.', MAX_SERIALS));
                rows.push(row);
            }
        }
    } catch (error) {
        if (!(error instanceof BadQuote)) throw error;
        throw new Refused(t('Row {0}: A quotation mark is missing or in the wrong place. Nothing was imported.', error.line));
    }
    // Under another name and without a single number: no minimum quantity, so nothing of the column was used
    const other = minimum ? undefined : columns.byPlace.get(MINIMUM);
    return { rows, errors, numbers, columns: other === undefined ? columns
        : { unused: [other, ...columns.unused], byPlace: new Map([...columns.byPlace].filter(([place]) => place !== MINIMUM)) } };
}

/**
 * Saves the rows of a file in the caller's stock change, in their order; a row the database refuses (its category needs a
 * location) is left out. giveNumbers: a row without a SKU gets the next number of its category's template.
 */
export function bookImport(change: StockChange, file: ImportFile, giveNumbers: boolean): { imported: number; errors: RowError[] } {
    const names = new Names(change.db), rows = new NewRows(file.rows.length), errors: RowError[] = [];
    for (const { line, category, item, serials } of file.rows) {
        const known = category === null ? null : names.categoryNamed(category);
        try {
            // Nothing is written before the row is known to be good, so a refused one leaves no category behind either
            const checked = checkNew(change, {
                ...item, categoryId: known?.id ?? null, templateId: giveNumbers ? known?.templateId ?? null : null,
                ...(known === null && category !== null ? { newCategory: category } : {}),
            }, names);
            const { id } = insertNew(change, checked, { names, rows, alsoInUse: file.numbers });
            for (const serial of serials) rows.unit(change, id, serial);
            // The history names the tables in the order they were first written to, so that is the one of the file
            if (rows.isFirst) writeRows(change, rows);
        } catch (error) {
            // Never one of the database: after it nothing more could be saved with PostgreSQL
            if (!(error instanceof Refused)) throw error;
            errors.push({ line, text: change.t('Row {0}: {1}', line, error.message) });
        }
    }
    writeRows(change, rows);
    return { imported: file.rows.length - errors.length, errors };
}

/**
 * What the list shows after an import (?importResult=): how many rows were saved, the columns that were not used or read
 * under another name, and the first errors in the order of the file. ok: goes away after some seconds, warn: stays.
 */
export function resultText(imported: number, errors: readonly RowError[], columns: ImportFile['columns'], t: Translate, tn: TranslatePlural): string {
    const notes = columnNotes(columns, t, tn);
    let result = `${errors.length + notes.length === 0 ? 'ok' : 'warn'}:${errors.length === 0 ? tn(imported, '{0} item imported successfully.', '{0} items imported successfully.')
        : t('{0} imported, {1} failed.', imported, errors.length)}`;
    const named = [...errors].sort((a, b) => a.line - b.line).slice(0, NAMED);
    for (const [i, text] of [...notes, ...named.map((error) => short(error.text, ERROR))].entries()) {
        const longer = `${result}${i <= notes.length ? ' ' : ' | '}${text}`;
        if (encodeURIComponent(longer).length >= RESULT) break;
        result = longer;
    }
    return result;
}
