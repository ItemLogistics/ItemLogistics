// The categories themselves (#65 step 11, Settings > Categories), with the rules of the .NET app's CategoryService and
// NumberTemplateService.SetCategoryTemplateAsync. A change is saved whole or not at all, the number template included.
import { all, get, int, run } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { flag, intOrNull, textOrNull } from './dto.ts';
import { KIT } from './items.ts';
import { checkCategoryLength, colorToStore, createCategory, nameTaken } from './names.ts';
import { isOn, ITEM_NUMBER, numberTemplates } from './numbers.ts';
import { hasSoftware } from './software-read.ts';

export interface CategoryInput {
    readonly name: string | null;
    /** Blank: none */
    readonly color: string | null;
    /** Whether its items need a location; null: as it is, for a new category no */
    readonly locationRequired: boolean | null;
    /** The number template of its new items, null for none. Left out: as it is, and so it stays while the module "numbers" is off. */
    readonly template?: number | null;
    /** Whether its devices can have software (#459). null or left out: as it is, for a new category no; so it stays while that module is off. */
    readonly hasSoftware?: boolean | null;
}

/** The template the category gets: undefined when it keeps its own; refused when it is gone or gives no numbers for items. */
function templateOf(change: StockChange, wanted: number | null | undefined): number | null | undefined {
    if (wanted === undefined || !isOn(change.db)) return undefined;
    if (wanted !== null && !numberTemplates(change.db).some((n) => n.id === wanted && n.kind === ITEM_NUMBER))
        throw new Refused(change.t('This number template no longer exists.'));
    return wanted;
}

/** The same for software: 1 for yes and NULL for no, never 0, so that a category without it is in the audit history as it was before there was any. */
const softwareOf = ({ db }: StockChange, wanted: boolean | null | undefined, stored: boolean): bigint | null =>
    ((hasSoftware(db) ? wanted : null) ?? stored) ? int(1) : null;

const notFound = (change: StockChange, id: number): Refused => new Refused(change.t('Category {0} not found.', id));

/** Makes a category; its Id. */
export function addCategory(change: StockChange, input: CategoryInput): number {
    const { id } = createCategory(change, input.name, input.color);
    const template = templateOf(change, input.template) ?? null;
    run(change.db, 'UPDATE "Categories" SET "LocationRequired" = ?, "NumberTemplateId" = ?, "HasSoftware" = ? WHERE "Id" = ?',
        int(input.locationRequired === true ? 1 : 0), template === null ? null : int(template), softwareOf(change, input.hasSoftware, false), int(id));
    return id;
}

/** Changes a category. withoutLocation: how many of its items have no location, when the input says that they need one. */
export function editCategory(change: StockChange, id: number, input: CategoryInput): { readonly withoutLocation: number } {
    const { db, t } = change;
    if (isBlank(input.name)) throw new Refused(t('Category name is required.'));
    const old = get(db, 'SELECT "Name", "LocationRequired", "NumberTemplateId", "HasSoftware" FROM "Categories" WHERE "Id" = ?', int(id));
    if (old === undefined) throw notFound(change, id);
    const name = trimNet(input.name!), { locationRequired } = input;
    // A name that stays is not checked: older databases may hold two that differ only in the case of an accented letter
    if (name !== String(old['Name'])) {
        checkCategoryLength(change, name);
        if (nameTaken(db, 'Categories', name, id)) throw new Refused(t("A category named '{0}' already exists.", name));
    }
    const wanted = templateOf(change, input.template);
    const template = wanted === undefined ? intOrNull(old['NumberTemplateId'], 'NumberTemplateId') : wanted;
    run(db, 'UPDATE "Categories" SET "Name" = ?, "Color" = ?, "LocationRequired" = ?, "NumberTemplateId" = ?, "HasSoftware" = ? WHERE "Id" = ?',
        name, colorToStore(change, input.color), int(locationRequired ?? flag(old['LocationRequired']) ? 1 : 0),
        template === null ? null : int(template), softwareOf(change, input.hasSoftware, flag(old['HasSoftware'])), int(id));
    // A kit holds no stock of its own, so it needs no location
    const withoutLocation = locationRequired !== true ? 0 : all(db, 'SELECT "Location" FROM "InventoryItems" WHERE "CategoryId" = ? AND "ItemType" <> ? -- any order', int(id), int(KIT))
        .filter((r) => isBlank(textOrNull(r['Location']))).length;
    return { withoutLocation };
}

/** Deletes a category; its items stay, without one. */
export function deleteCategory(change: StockChange, id: number): void {
    // Foreign keys are off on Node's connections (db/sqlite.ts), so the items are unlinked by hand
    run(change.db, 'UPDATE "InventoryItems" SET "CategoryId" = NULL WHERE "CategoryId" = ?', int(id));
    if (run(change.db, 'DELETE FROM "Categories" WHERE "Id" = ?', int(id)) === 0) throw notFound(change, id);
}
