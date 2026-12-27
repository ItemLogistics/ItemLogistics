// The import of clients from a CSV file (#65 step 10f; ClientImportService of the .NET app). The first row names the
// columns, in any order and spelling ("First Name", "first_name" and "FirstName" are the same), in English or German; a name
// is all a row needs. The columns nothing was read from are named.
// A quotation mark in the wrong place refuses the whole file (lib/item-csv.ts), as in the import of items.
// Everything is saved in one stock change: nobody else can give away a number while the rows are checked, and a refused
// number template imports nothing. A row with a problem is left out and named; a name on file, or twice in the file, is
// counted as skipped.
import { columnKey } from '../../lib/csv-columns.ts';
import { trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import { BadQuote, itemCsvForm, itemCsvRecords, type ItemCsvRecord } from '../../lib/item-csv.ts';
import type { StockChange } from '../../stock/change.ts';
import { insertClient, type ClientInput } from '../../stock/clients.ts';
import { CLIENT_NUMBER, takeMany } from '../../stock/numbers.ts';
import type { Translate } from '../texts/catalog.ts';
import { displayName } from '../dashboard/summary.ts';
import { listClients, numberTooLong, splitName } from './store.ts';

export interface ImportResult {
    readonly imported: number;
    readonly skipped: number;
    readonly errors: readonly string[];
    /** The names of the columns that were not used, as in the file. */
    readonly unused: readonly string[];
}

/** The columns by the keys of their English names, and the German names of each. "E-Mail" is spelled as in English. */
const ENGLISH = ['name', 'firstname', 'lastname', 'customernumber', 'number', 'phone', 'email', 'dateofbirth', 'address', 'notes'];
const GERMAN: ReadonlyMap<string, string> = new Map([
    ['Vorname', 'firstname'], ['Nachname', 'lastname'], ['Kundennummer', 'customernumber'], ['Nummer', 'number'], ['Telefon', 'phone'],
    ['Geburtsdatum', 'dateofbirth'], ['Adresse', 'address'], ['Notizen', 'notes'],
].map(([name, column]) => [columnKey(name!), column!]));

/** The place of each column in the file, and the names of those that are not used. The first of two for the same column wins. */
export function clientColumns(header: readonly string[]): { readonly columns: ReadonlyMap<string, number>; readonly unused: readonly string[] } {
    const columns = new Map<string, number>(), german = new Set<string>();
    header.forEach((cell, i) => {
        const key = columnKey(cell), column = GERMAN.get(key) ?? key;
        if (!ENGLISH.includes(column) || columns.has(column)) return;
        // Both name the customer number. In one language a file may have both (a row uses the first of them it has), in two the first wins
        const twin = column === 'number' ? 'customernumber' : column === 'customernumber' ? 'number' : null;
        if (twin !== null && columns.has(twin) && german.has(twin) !== GERMAN.has(key)) return;
        columns.set(column, i);
        if (GERMAN.has(key)) german.add(column);
    });
    // "Name" beside "Vorname" is the last name (or the whole one: nameFrom)
    if (german.has('firstname') && !columns.has('lastname') && columns.has('name')) columns.set('lastname', columns.get('name')!);
    // A last name belongs to a first one; "Name" is the whole name
    if (!columns.has('firstname')) columns.delete('lastname');
    const used = new Set(columns.values());
    return { columns, unused: header.filter((cell, i) => cell !== '' && !used.has(i)) };
}

// Four digits for the year: in a date of birth, 45 could be 1945 or 2045.
const DATES: readonly [RegExp, year: number, month: number, day: number][] = [
    [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, 1, 2, 3], [/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, 3, 2, 1], [/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, 3, 1, 2],
];

/** Whether yyyy-MM-dd is a day of the calendar, from year 1 on. */
export function isDay(text: string): boolean {
    const date = new Date(`${text}T00:00:00Z`);
    return /^\d{4}-\d\d-\d\d$/.test(text) && !text.startsWith('0000') && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** A date of birth as yyyy-MM-dd; null when it is none of the forms, or no day. */
export function birthDate(text: string): string | null {
    for (const [form, year, month, day] of DATES) {
        const m = text.match(form);
        if (m === null) continue;
        const written = `${m[year]}-${m[month]!.padStart(2, '0')}-${m[day]!.padStart(2, '0')}`;
        return isDay(written) ? written : null;
    }
    return null;
}

/** Whether a name has the first name in it, as whole words: "Hans Weiß" and "Weiß, Hans" have "Hans". */
function hasFirst(name: string, first: string): boolean {
    const words = (text: string): string => ` ${upperOrdinal(text).split(/[\s,]+/).filter((word) => word !== '').join(' ')} `;
    return words(name).includes(words(first));
}

/** First and last name from their own columns, or from the one with the whole name: also when last is that one and has the first name in it. */
function nameFrom(first: string | null, last: string | null, whole: string | null, lastIsWhole: boolean): [string, string | null] | null {
    if (first !== null && !(lastIsWhole && last !== null && hasFirst(last, first))) return [first, last];
    return whole === null ? null : splitName(whole).map((part) => (part === null ? null : trimNet(part))) as [string, string | null];
}

/** The records of a file, their line breaks as the form of a client sends them, or what is wrong with its quotation marks. */
export function clientRecords(text: string, t: Translate): ItemCsvRecord[] | string {
    try {
        return Array.from(itemCsvRecords(text, itemCsvForm(text), false), ({ line, cells }) => ({ line, cells: cells.map((cell) => cell.replace(/\r\n?/g, '\n')) }));
    } catch (error) {
        if (!(error instanceof BadQuote)) throw error;
        return t('Row {0}: A quotation mark is missing or in the wrong place. Nothing was imported.', error.line);
    }
}

/** Imports the records of a file in the caller's stock change. A problem names the line its row starts on. */
export function importClients(change: StockChange, records: readonly ItemCsvRecord[], numberTemplateId: number | null): ImportResult {
    const { t } = change;
    const { columns, unused } = clientColumns(records[0]?.cells ?? []);
    if (!columns.has('name') && !columns.has('firstname'))
        return { imported: 0, skipped: 0, errors: [t('The first row must be a header with a Name or FirstName column.')], unused: [] };

    const existing = listClients(change.db);
    const names = new Set(existing.map((c) => upperOrdinal(c.displayName)));
    // Who has a number, by the number in upper case
    const owners = new Map<string, string>();
    for (const c of existing) if (c.number !== null) owners.set(upperOrdinal(c.number), c.displayName);
    const found: ClientInput[] = [], errors: string[] = [];
    const lastIsWhole = columns.get('lastname') === columns.get('name');
    let skipped = 0;

    records.forEach(({ line: row, cells: record }, i) => {
        if (i === 0 || record.every((cell) => cell === '')) return;
        const value = (column: string): string | null => record[columns.get(column) ?? -1] || null;
        const name = nameFrom(value('firstname'), value('lastname'), value('name'), lastIsWhole);
        if (name === null) return void errors.push(t('Row {0}: no name.', row));
        const birth = value('dateofbirth');
        const dateOfBirth = birth === null ? null : birthDate(birth);
        if (birth !== null && dateOfBirth === null) return void errors.push(t('Row {0}: date of birth must look like 1990-04-02 or 4/2/1990.', row));
        const [firstName, lastName] = name;
        const shown = displayName(firstName, lastName);
        if (names.has(upperOrdinal(shown))) return void skipped++;
        const number = value('customernumber') ?? value('number');
        const tooLong = number === null ? null : numberTooLong(change, number);
        if (tooLong !== null) return void errors.push(t('Row {0}: {1}', row, tooLong));
        const owner = number === null ? undefined : owners.get(upperOrdinal(number));
        if (owner !== undefined) return void errors.push(t('Row {0}: the customer number {1} already belongs to {2}.', row, number!, owner));
        if (number !== null) owners.set(upperOrdinal(number), shown);
        names.add(upperOrdinal(shown));
        found.push({ firstName, lastName, dateOfBirth, number, phone: value('phone'), email: value('email'), address: value('address'), notes: value('notes') });
    });

    // After all rows, so that a number typed in a later row is not given away before
    const given = takeMany(change, numberTemplateId, CLIENT_NUMBER, found.filter((c) => c.number === null).length, new Set(owners.keys()));
    let next = 0;
    for (const c of found) insertClient(change, c.number === null ? { ...c, number: given[next++] ?? null } : c);
    return { imported: found.length, skipped, errors, unused };
}
