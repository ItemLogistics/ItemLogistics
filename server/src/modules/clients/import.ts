// The import of clients from a CSV file (#65 step 10f; ClientImportService of the .NET app). The first row names the
// columns, in any order and spelling ("First Name", "first_name" and "FirstName" are the same); a name is all a row needs.
// Everything is saved in one stock change: nobody else can give away a number while the rows are checked, and a refused
// number template imports nothing. A row with a problem is left out and named; a name on file, or twice in the file, is
// counted as skipped.
import { displayName } from '../dashboard/summary.ts';
import { toLowerNet, trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import type { StockChange } from '../../stock/change.ts';
import { insertClient, type ClientInput } from '../../stock/clients.ts';
import { CLIENT_NUMBER, takeMany } from '../../stock/numbers.ts';
import { listClients, splitName } from './store.ts';

export interface ImportResult {
    readonly imported: number;
    readonly skipped: number;
    readonly errors: readonly string[];
}

// char.IsLetter of one UTF-16 unit; half a character is none
const isLetter = (unit: string): boolean => /^\p{L}$/u.test(unit);

/** The place of each column by the letters of its name in lower case; the first of two with the same name. */
function columnsOf(header: readonly string[]): Map<string, number> {
    const columns = new Map<string, number>();
    header.forEach((cell, i) => {
        const key = toLowerNet(cell.split('').filter(isLetter).join(''));
        if (!columns.has(key)) columns.set(key, i);
    });
    return columns;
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

/** First and last name from their own columns, or from the one with the whole name. */
function nameFrom(first: string | null, last: string | null, whole: string | null): [string, string | null] | null {
    if (first !== null) return [first, last];
    return whole === null ? null : splitName(whole).map((part) => (part === null ? null : trimNet(part))) as [string, string | null];
}

/** Imports the records of a file (lib/csv-read.ts) in the caller's stock change. */
export function importClients(change: StockChange, records: readonly (readonly string[])[], numberTemplateId: number | null): ImportResult {
    const { t } = change;
    const columns = columnsOf(records[0] ?? []);
    if (!columns.has('name') && !columns.has('firstname'))
        return { imported: 0, skipped: 0, errors: [t('The first row must be a header with a Name or FirstName column.')] };

    const existing = listClients(change.db);
    const names = new Set(existing.map((c) => upperOrdinal(c.displayName)));
    // Who has a number, by the number in upper case
    const owners = new Map<string, string>();
    for (const c of existing) if (c.number !== null) owners.set(upperOrdinal(c.number), c.displayName);
    const found: ClientInput[] = [], errors: string[] = [];
    let skipped = 0;

    records.forEach((record, i) => {
        if (i === 0 || record.every((cell) => cell === '')) return;
        const value = (column: string): string | null => record[columns.get(column) ?? -1] || null;
        const row = i + 1;
        const name = nameFrom(value('firstname'), value('lastname'), value('name'));
        if (name === null) return void errors.push(t('Row {0}: no name.', row));
        const birth = value('dateofbirth');
        const dateOfBirth = birth === null ? null : birthDate(birth);
        if (birth !== null && dateOfBirth === null) return void errors.push(t('Row {0}: date of birth must look like 1990-04-02 or 4/2/1990.', row));
        const [firstName, lastName] = name;
        const shown = displayName(firstName, lastName);
        if (names.has(upperOrdinal(shown))) return void skipped++;
        const number = value('customernumber') ?? value('number');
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
    return { imported: found.length, skipped, errors };
}
