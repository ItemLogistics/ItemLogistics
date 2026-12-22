// The numbers a number template gives (#65 step 10b, read only; NumberTemplateService, NumberTemplateText and
// NumberTemplateRepository.NumbersInUseAsync): the prefix and the next number, filled with zeros to the template's
// digits, without those a client or an item has already, ignoring case.
import { all, type Db, type Row } from '../db/sqlite.ts';
import { upperOrdinal } from '../lib/dotnet-case.ts';
import { int32 } from './items.ts';

export const CLIENT_NUMBER = 0, ITEM_NUMBER = 1;

export interface NumberTemplate {
    readonly id: number;
    readonly kind: number;
    readonly prefix: string;
    readonly next: number;
    readonly digits: number;
}

export interface FreeNumber {
    readonly number: string;
    readonly value: number;
}

const template = (r: Row): NumberTemplate => ({
    id: int32(r['Id'], 'Id'), kind: int32(r['Kind'], 'Kind'), prefix: String(r['Prefix']), next: Number(r['NextNumber']), digits: int32(r['Digits'], 'Digits'),
});

/** Every template, those of the clients first. */
export const numberTemplates = (db: Db): NumberTemplate[] =>
    all(db, 'SELECT "n"."Id", "n"."Kind", "n"."Prefix", "n"."NextNumber", "n"."Digits" FROM "NumberTemplates" AS "n" ORDER BY "n"."Kind", "n"."Id"').map(template);

export const formatNumber = (t: NumberTemplate, value: number): string => t.prefix + String(value).padStart(t.digits, '0');

const ASCII = /^[\x00-\x7f]*$/;

/** Those of the numbers that a client or an item has, in upper case (upperOrdinal). */
function numbersInUse(db: Db, numbers: readonly string[]): Set<string> {
    // NOCASE ignores the case of A to Z only, and is what the indexes are sorted by. Other letters are rare in a
    // template; then every number is compared here.
    const asked = numbers.every((n) => ASCII.test(n)) ? numbers : [];
    const only = (column: string): string => (asked.length === 0 ? `${column} IS NOT NULL` : `${column} COLLATE NOCASE IN (${asked.map(() => '?').join(', ')})`);
    const used = [
        ...all(db, `SELECT "c"."Number" AS "Text" FROM "Clients" AS "c" WHERE ${only('"c"."Number"')}`, ...asked),
        ...all(db, `SELECT "i"."SKU" AS "Text" FROM "InventoryItems" AS "i" WHERE ${only('"i"."SKU"')}`, ...asked),
    ];
    return new Set(used.map((r) => upperOrdinal(String(r['Text']))));
}

/** The next numbers of a template that nobody has yet. It asks only about the numbers it would give. */
export function freeNumbers(db: Db, t: NumberTemplate, count: number): FreeNumber[] {
    const free: FreeNumber[] = [];
    for (let start = t.next; free.length < count;) {
        // A few more than needed, because typed numbers can be among them
        const batch = Math.min(Math.max(count - free.length + 10, 10), 500);
        const candidates = Array.from({ length: batch }, (_, i) => ({ number: formatNumber(t, start + i), value: start + i }));
        const used = numbersInUse(db, candidates.map((c) => c.number));
        free.push(...candidates.filter((c) => !used.has(upperOrdinal(c.number))).slice(0, count - free.length));
        start += batch;
    }
    return free;
}
