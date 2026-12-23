// The number templates themselves (#65 step 11, Settings > Number Templates), with the rules of the .NET app's
// NumberTemplateService and NumberTemplateText. A template is written as its next number: the digits at the end count,
// leading zeros stay, so K-0099 is followed by K-0100. The numbers it gives are in stock/numbers.ts.
import { get, int, run } from '../../db/sqlite.ts';
import { equalsIgnoreCase, trimNet } from '../../lib/dotnet-case.ts';
import type { Translate } from '../texts/catalog.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { formatNumber, numberTemplates } from '../../stock/numbers.ts';

export const MAXIMUM_LENGTH = 40;
const MAXIMUM_DIGITS = 15;

export interface TemplateText {
    readonly prefix: string;
    readonly next: number;
    readonly digits: number;
}

/** A template from the text somebody typed, refused with a sentence for them. */
export function parseTemplate(t: Translate, entered: string | null): TemplateText {
    const text = trimNet(entered ?? '');
    if (text === '') throw new Refused(t('Enter the next number, for example K-0001.'));
    if (text.length > MAXIMUM_LENGTH) throw new Refused(t('A template can be at most {0} characters long.', MAXIMUM_LENGTH));
    const digits = /[0-9]*$/.exec(text)![0];
    if (digits === '') throw new Refused(t('A template ends with its next number, for example K-0001.'));
    if (digits.length > MAXIMUM_DIGITS) throw new Refused(t('The number at the end can have at most {0} digits.', MAXIMUM_DIGITS));
    return { prefix: text.slice(0, text.length - digits.length), next: Number(digits), digits: digits.length };
}

// The prefix decides which template a scanned number belongs to, so two templates must not share it.
function checked(change: StockChange, entered: string | null, exceptId: number | null): TemplateText {
    const wanted = parseTemplate(change.t, entered);
    const other = numberTemplates(change.db).find((n) => n.id !== exceptId && equalsIgnoreCase(n.prefix, wanted.prefix));
    if (other !== undefined)
        throw new Refused(change.t('The template {0} already gives numbers that start like this.', formatNumber(other, other.next)));
    return wanted;
}

function known(change: StockChange, id: number): void {
    if (get(change.db, 'SELECT "Id" FROM "NumberTemplates" WHERE "Id" = ?', int(id)) === undefined)
        throw new Refused(change.t('This number template no longer exists.'));
}

/** Adds a template for clients or items (stock/numbers.ts CLIENT_NUMBER, ITEM_NUMBER); its first number. */
export function addTemplate(change: StockChange, kind: number, entered: string | null): string {
    const { prefix, next, digits } = checked(change, entered, null);
    const id = Number(change.db.prepare('INSERT INTO "NumberTemplates" ("Kind", "Prefix", "NextNumber", "Digits") VALUES (?, ?, ?, ?)')
        .run(int(kind), prefix, int(next), int(digits)).lastInsertRowid);
    return formatNumber({ id, kind, prefix, next, digits }, next);
}

export function editTemplate(change: StockChange, id: number, entered: string | null): void {
    known(change, id);
    const { prefix, next, digits } = checked(change, entered, id);
    run(change.db, 'UPDATE "NumberTemplates" SET "Prefix" = ?, "NextNumber" = ?, "Digits" = ? WHERE "Id" = ?', prefix, int(next), int(digits), int(id));
}

/** Deletes a template: its categories have none then, and the numbers it gave stay. */
export function deleteTemplate(change: StockChange, id: number): void {
    known(change, id);
    run(change.db, 'UPDATE "Categories" SET "NumberTemplateId" = NULL WHERE "NumberTemplateId" = ?', int(id));
    run(change.db, 'DELETE FROM "NumberTemplates" WHERE "Id" = ?', int(id));
}
