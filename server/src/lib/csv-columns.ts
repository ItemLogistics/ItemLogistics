// The header line of an imported CSV file: how the name of a column is compared, and what the message after the import
// says about the columns it did not use.
import type { Translate, TranslatePlural } from '../modules/texts/catalog.ts';
import { toLowerNet } from './dotnet-case.ts';

// char.IsLetter of one UTF-16 unit; half a character is none
const isLetter = (unit: string): boolean => /^\p{L}$/u.test(unit);

/** The letters of a column's name in lower case: "First Name", "first_name", "First-Name:" and "FirstName" are the same. */
export const columnKey = (name: string): string => toLowerNet(name.normalize('NFC').split('').filter(isLetter).join(''));

/** The start of a text in one line, at most this many characters (never half of one), with "…" where it was cut. */
export function short(text: string, max: number): string {
    // Two units a character are always enough to see that it is longer, so a cell of 2 MB is not taken apart
    const start = [...text.replace(/[\r\n]+/g, ' ').slice(0, 2 * max + 2)];
    return start.length > max ? `${start.slice(0, max).join('')}…` : start.join('');
}

/** The columns a message names, and the most characters of a name. */
const NAMED = 5, NAME = 40;

/** The name of a column as the file writes it, for a message. */
export const columnName = (name: string): string => short(name, NAME);

/** The first of the columns, and how many more there are. */
export const columnList = (columns: readonly string[], t: Translate): string => (columns.length <= NAMED ? columns.join(', ')
    : t('{0} and {1} more', columns.slice(0, NAMED).join(', '), columns.length - NAMED));

/** The sentence about the columns that were not used; null when there is none. */
export const notUsed = (names: readonly string[], t: Translate, tn: TranslatePlural): string | null => (names.length === 0 ? null
    : tn(names.length, '{0} column was not used: {1}.', '{0} columns were not used: {1}.', columnList(names.map(columnName), t)));
