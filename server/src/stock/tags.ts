// The tags themselves (#65 step 11, Settings > Tags), with the rules of the .NET app's TagService. Those of an item are in
// item-fields.ts and names.ts.
import { get, int, run } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { checkTagLength, nameTaken } from './names.ts';

const notFound = (change: StockChange, id: number): Refused => new Refused(change.t('Tag {0} not found.', id));

function required(change: StockChange, name: string | null): string {
    if (isBlank(name)) throw new Refused(change.t('Tag name is required.'));
    return trimNet(name!);
}

function ensureFree(change: StockChange, name: string, exceptId?: number): void {
    checkTagLength(change, name);
    if (nameTaken(change.db, 'Tags', name, exceptId)) throw new Refused(change.t("A tag named '{0}' already exists.", name));
}

/** Makes a tag; its name as it is stored. */
export function addTag(change: StockChange, entered: string | null): string {
    const name = required(change, entered);
    ensureFree(change, name);
    run(change.db, 'INSERT INTO "Tags" ("Name") VALUES (?)', name);
    return name;
}

export function editTag(change: StockChange, id: number, entered: string | null): void {
    const name = required(change, entered);
    const old = get(change.db, 'SELECT "Name" FROM "Tags" WHERE "Id" = ?', int(id));
    if (old === undefined) throw notFound(change, id);
    // A name that stays is not checked, as for a category
    if (name !== String(old['Name'])) ensureFree(change, name, id);
    run(change.db, 'UPDATE "Tags" SET "Name" = ? WHERE "Id" = ?', name, int(id));
}

/** Deletes a tag, from its items too. */
export function deleteTag(change: StockChange, id: number): void {
    // Foreign keys are off on Node's connections (db/sqlite.ts), so the rows of the items are deleted by hand
    run(change.db, 'DELETE FROM "InventoryItemTags" WHERE "TagId" = ?', int(id));
    if (run(change.db, 'DELETE FROM "Tags" WHERE "Id" = ?', int(id)) === 0) throw notFound(change, id);
}
