// The columns of an item import by the header line of the file (import.ts).
//
// The columns have a fixed order (COLUMNS). A header that names Type, Name and Quantity, in English or German, and has a
// known name at another place than this order gives it, but not at its own, goes by its names: any order, a column with an
// unknown name is left out, and the first of two for the same field wins. Every other file goes by the places, whatever its
// header says; only a second name for a field that is named before (Menge behind Quantity) is left out there too, and a
// column at the place of the serial numbers (#10) that is not called so: files had their own columns there before.
// The message after the import names what was left out, and what was read by its place under another name.
import { columnKey, columnList, columnName, notUsed } from '../../lib/csv-columns.ts';
import type { Translate, TranslatePlural } from '../texts/catalog.ts';

export const COLUMNS = ['Type', 'Name', 'Quantity', 'MinimumQuantity', 'SKU', 'Location', 'Category', 'ExpiryDate', 'Description', 'ScanWarning', 'Tags',
    'SerialNumbers'] as const;
/** As the German pages call them, in the same order. */
export const GERMAN = ['Art', 'Name', 'Menge', 'Mindestmenge', 'SKU', 'Lagerort', 'Kategorie', 'Ablaufdatum', 'Beschreibung', 'Scan-Hinweis', 'Schlagwörter',
    'Seriennummern'] as const;
export const MINIMUM = 3, SERIALS = 11;
/** The minimum quantity in the item window, and in the table of the inventory. */
const SHORT = ['Min. Menge', 'Min.'];

const PLACES = new Map([...COLUMNS.entries(), ...GERMAN.entries(), ...SHORT.map((name) => [MINIMUM, name] as const)].map(([place, name]) => [columnKey(name), place]));

export interface ItemColumns {
    /** For each of COLUMNS the place in the file, -1 for none. */
    readonly order: readonly number[];
    readonly unused: readonly string[];
    /** The columns read by their place under a name that is not theirs, by that place. */
    readonly byPlace: ReadonlyMap<number, string>;
}

export function itemColumns(header: readonly string[]): ItemColumns {
    const keys = header.map(columnKey), fields = keys.map((key) => PLACES.get(key) ?? -1);
    const first = COLUMNS.map((_, place) => fields.indexOf(place));
    const named = first.slice(0, 3).every((i) => i !== -1);
    // Another name for a field that has one. The same name twice is none: such a file always went by its places
    const second = fields.map((field, i) => field !== -1 && keys[first[field]!] !== keys[i]);
    const isAt = (i: number): boolean => fields[i] === i && !second[i];
    if (named && fields.some((field, i) => field !== -1 && !second[i] && !isAt(field)))
        return { order: first, unused: header.filter((name, i) => name !== '' && !first.includes(i)), byPlace: new Map() };
    const leftOut = (i: number): boolean => i >= COLUMNS.length || (i === SERIALS && fields[i] !== SERIALS) || (named && second[i] === true);
    return {
        order: COLUMNS.map((_, place) => (leftOut(place) ? -1 : place)), unused: header.filter((name, i) => name !== '' && leftOut(i)),
        byPlace: new Map([...header.slice(0, COLUMNS.length).entries()].filter(([i, name]) => name !== '' && fields[i] !== i && !leftOut(i))),
    };
}

/** What the message after an import says about the columns; none when every column has a known name and was used. */
export function columnNotes({ unused, byPlace }: Pick<ItemColumns, 'unused' | 'byPlace'>, t: Translate, tn: TranslatePlural): string[] {
    const placed = [...byPlace].map(([place, name]) => `${columnName(name)} (${COLUMNS[place]!})`);
    const left = notUsed(unused, t, tn);
    return [
        ...(left === null ? [] : [left]),
        ...(placed.length === 0 ? [] : [tn(placed.length, '{0} column was read by its place, not by its name: {1}.', '{0} columns were read by their place, not by their name: {1}.',
            columnList(placed, t))]),
    ];
}
