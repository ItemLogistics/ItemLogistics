// The numbers a number template gives (#65 steps 10b, 10f and 10i; NumberTemplateService, NumberTemplateText and
// NumberTemplateRepository.NumbersInUseAsync): the prefix and the next number, filled with zeros to the template's
// digits, without those a client, an item or a piece of one (its serial number, #10) has already, ignoring case.
// takeMany gives numbers away, in the caller's stock change, so that nobody else gives away the same one.
import { all, get, int, run, type Db, type Row } from '../db/db.ts';
import { upperOrdinal } from '../lib/dotnet-case.ts';
import * as registry from '../modules/registry.ts';
import { Refused, type StockChange } from './change.ts';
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

/** Whether the numbers module is on (NumberTemplateService.IsOnAsync). */
export const isOn = (db: Db): boolean => registry.isOn(db, 'numbers');

const SELECT = 'SELECT "n"."Id", "n"."Kind", "n"."Prefix", "n"."NextNumber", "n"."Digits" FROM "NumberTemplates" AS "n"';

/** Every template, those of the clients first. */
export const numberTemplates = (db: Db): NumberTemplate[] => all(db, `${SELECT} ORDER BY "n"."Kind", "n"."Id"`).map(template);

export const formatNumber = (t: NumberTemplate, value: number): string => t.prefix + String(value).padStart(t.digits, '0');

const ASCII = /^[\x00-\x7f]*$/;

/** Those of the numbers that a client, an item or a piece has, in upper case (upperOrdinal). A removed piece may still have its label. */
export function numbersInUse(db: Db, numbers: readonly string[]): Set<string> {
    // Without this, a list whose own numbers fill a whole look would read every number, once for each look
    if (numbers.length === 0) return new Set();
    // NOCASE ignores the case of A to Z only, and is what the indexes are sorted by. Other letters are rare in a
    // template; then every number is compared here.
    const asked = numbers.every((n) => ASCII.test(n)) ? numbers : [];
    const only = (column: string): string => (asked.length === 0 ? `${column} IS NOT NULL` : `${column} COLLATE NOCASE IN (${asked.map(() => '?').join(', ')})`);
    const used = [
        ...all(db, `SELECT "c"."Number" AS "Text" FROM "Clients" AS "c" WHERE ${only('"c"."Number"')} -- any order`, ...asked),
        ...all(db, `SELECT "i"."SKU" AS "Text" FROM "InventoryItems" AS "i" WHERE ${only('"i"."SKU"')} -- any order`, ...asked),
        ...all(db, `SELECT "u"."SerialKey" AS "Text" FROM "ItemUnits" AS "u" WHERE "u"."SerialKey" IN (${numbers.map(() => '?').join(', ')}) -- any order`, ...numbers.map(upperOrdinal)),
    ];
    return new Set(used.map((r) => upperOrdinal(String(r['Text']))));
}

/** Every number a client, an item or a piece has, in upper case (upperOrdinal). */
export const allNumbersInUse = (db: Db): Set<string> => new Set(all(db, `SELECT "c"."Number" AS "Text" FROM "Clients" AS "c" WHERE "c"."Number" IS NOT NULL
    UNION ALL SELECT "i"."SKU" FROM "InventoryItems" AS "i" WHERE "i"."SKU" IS NOT NULL UNION ALL SELECT "u"."SerialKey" FROM "ItemUnits" AS "u" -- any order`).map((r) => upperOrdinal(String(r['Text']))));

/**
 * The next numbers of a template that nobody has yet. It asks only about the numbers it would give. alsoInUse: numbers that
 * are not saved yet, in upper case (upperOrdinal). known: every number in use (allNumbersInUse), for a caller that needs
 * many numbers one after another and keeps the set up to date: nothing is read then.
 */
export function freeNumbers(db: Db, t: NumberTemplate, count: number, alsoInUse: ReadonlySet<string> = new Set(),
    known?: ReadonlySet<string>): FreeNumber[] {
    const free: FreeNumber[] = [];
    for (let start = t.next; free.length < count;) {
        // A few more than needed, because typed numbers can be among them; with known no look costs a read
        const batch = known === undefined ? Math.min(count - free.length + 10, 500) : count - free.length;
        const candidates = Array.from({ length: batch }, (_, i) => ({ number: formatNumber(t, start + i), value: start + i }))
            .filter((c) => !alsoInUse.has(upperOrdinal(c.number)));
        const used = known ?? numbersInUse(db, candidates.map((c) => c.number));
        free.push(...candidates.filter((c) => !used.has(upperOrdinal(c.number))).slice(0, count - free.length));
        start += batch;
    }
    return free;
}

/**
 * Takes the next free numbers of a template: none without a template, for a count of
 * 0 or while the module is off; refused when the template is gone or gives numbers of the other kind. alsoInUse, known: as
 * for freeNumbers.
 */
export function takeMany(change: StockChange, templateId: number | null, kind: number, count: number,
    alsoInUse: ReadonlySet<string> = new Set(), known?: ReadonlySet<string>): string[] {
    const { db } = change;
    if (templateId === null || count <= 0 || !isOn(db)) return [];
    const row = get(db, `${SELECT} WHERE "n"."Id" = ?`, int(templateId));
    const found = row === undefined ? null : template(row);
    if (found === null || found.kind !== kind)
        throw new Refused(change.t('This number template no longer exists. Choose another one or type a number.'));
    const numbers = freeNumbers(db, found, count, alsoInUse, known);
    run(db, 'UPDATE "NumberTemplates" SET "NextNumber" = ? WHERE "Id" = ?', int(numbers.at(-1)!.value + 1), int(templateId));
    return numbers.map((n) => n.number);
}
