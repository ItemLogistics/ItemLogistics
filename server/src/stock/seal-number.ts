// The number of a new seal (#460): which numbers are other codes already, and the next one for who prints seals here. "Next number" counts on from the
// highest SEAL-00001 there is, in the booking that puts the seal on, so two people never get the same. Nothing is reserved: a number that was taken
// back as a wrong one comes again.
import { all, get, type Db } from '../db/db.ts';
import { codeForms } from './code-forms.ts';
import { labelledId } from './location-label.ts';
import { numbersInUse } from './numbers.ts';
import { isUsed } from './seal-read.ts';
import { serialKey } from './units.ts';

/** Whether a scan of this number would find something else: an item, a piece by either of its numbers, a client, one of their machines, or the label of a location. */
export function isOtherCode(db: Db, number: string): boolean {
    // numbersInUse gives every number there is when one asked about is not ASCII
    const forms = codeForms(number), used = numbersInUse(db, forms), has = (sql: string): boolean => forms.some((form) => get(db, sql, serialKey(form)) !== undefined);
    return labelledId(number) !== null || forms.some((form) => used.has(serialKey(form))) || has('SELECT 1 FROM "ItemUnits" WHERE "AssetKey" = ?')
        || has('SELECT 1 FROM "ClientMachines" WHERE "NumberKey" = ? LIMIT 1 -- any order');
}

/**
 * The next number that nothing has. A number with more than nine digits was typed and is no counter: it is not counted on, and never read as a number by
 * the database, which cannot hold twenty digits. Numbers in between that are an SKU or the like are stepped over.
 */
export function nextSealNumber(db: Db): string {
    const highest = all(db, `SELECT "NumberKey" FROM "Seals" WHERE substr("NumberKey", 1, 5) = 'SEAL-' -- any order`)
        .reduce((most, row) => Math.max(most, Number(/^SEAL-(\d{1,9})$/.exec(String(row['NumberKey']))?.[1] ?? 0)), 0);
    for (let value = highest + 1; ; value++) {
        const number = `SEAL-${String(value).padStart(5, '0')}`;
        if (!isUsed(db, number) && !isOtherCode(db, number)) return number;
    }
}
