// The names an item is saved with (#65 step 10i): its tags and its category, with the rules of the .NET app's TagRepository
// and CategoryService. A name typed in another case means the one that is there; both sides are compared here, as SQLite
// ignores the case only for A to Z.
import { all, insert, int, run, type Db } from '../db/db.ts';
import { isColor } from '../lib/color.ts';
import { isBlank, toLowerNet, trimNet, upperOrdinal } from '../lib/dotnet-case.ts';
import { INDEXED_MAX } from '../lib/text-length.ts';
import { Refused, type StockChange } from './change.ts';
import { checkPlaces } from './check-places.ts';
import { flag, intOrNull } from './dto.ts';
import { int32 } from './items.ts';
import { allNumbersInUse, isOn, ITEM_NUMBER, numberTemplates } from './numbers.ts';

/** Rows found by their name: the one written so, else the first that differs only in upper and lower case. */
export class Spellings<T extends { readonly name: string }> {
    private readonly exact = new Map<string, T>();
    private readonly folded = new Map<string, T>();
    private readonly fold: (name: string) => string;
    constructor(rows: readonly T[], fold: (name: string) => string) {
        // A name that is not found is added next: folded once for both
        let last = '', folded = '';
        this.fold = (name) => {
            if (name !== last) [last, folded] = [name, fold(name)];
            return folded;
        };
        rows.forEach((row) => this.add(row));
    }

    find(name: string): T | undefined {
        return this.exact.get(name) ?? this.folded.get(this.fold(name));
    }

    add(row: T): void {
        if (!this.exact.has(row.name)) this.exact.set(row.name, row);
        const folded = this.fold(row.name);
        if (!this.folded.has(folded)) this.folded.set(folded, row);
    }
}

interface PlaceName {
    readonly name: string;
    readonly check: boolean;
}

export interface CategoryRow {
    readonly id: number;
    readonly name: string;
    readonly locationRequired: boolean;
    /** The number template for the SKUs of its items. */
    readonly templateId: number | null;
}

/**
 * The names of one stock change, each table read once, when it is first asked for: so that an import of thousands of rows
 * does not read a table thousands of times. Make it inside the change (a busy database runs the change again), and give it
 * to every function that adds a name, which then adds it here too.
 */
export class Names {
    private readonly db: Db;
    private ofCategories: { readonly byName: Spellings<CategoryRow>; readonly byId: Map<number, CategoryRow> } | null = null;
    private ofTags: Spellings<{ readonly id: number; readonly name: string }> | null = null;
    private ofLocations: Spellings<PlaceName> | null = null;
    private ofTemplates: ReadonlySet<number> | null | undefined;
    private inUse: Set<string> | null = null;
    private readonly given = new Set<string>();
    constructor(db: Db) {
        this.db = db;
    }

    private get allCategories() {
        if (this.ofCategories === null) {
            const rows = all(this.db, 'SELECT "Id", "Name", "LocationRequired", "NumberTemplateId" FROM "Categories" ORDER BY "Id"').map((r): CategoryRow => ({
                id: int32(r['Id'], 'Id'), name: String(r['Name']), locationRequired: flag(r['LocationRequired']),
                templateId: intOrNull(r['NumberTemplateId'], 'NumberTemplateId'),
            }));
            this.ofCategories = { byName: new Spellings(rows, upperOrdinal), byId: new Map(rows.map((c) => [c.id, c])) };
        }
        return this.ofCategories;
    }

    category(id: number): CategoryRow | null {
        return this.allCategories.byId.get(id) ?? null;
    }

    categoryNamed(name: string): CategoryRow | null {
        return this.allCategories.byName.find(trimNet(name)) ?? null;
    }

    addCategory(row: CategoryRow): void {
        const { byName, byId } = this.allCategories;
        byName.add(row);
        byId.set(row.id, row);
    }

    get tags(): Spellings<{ readonly id: number; readonly name: string }> {
        return this.ofTags ??= new Spellings(all(this.db, 'SELECT "Id", "Name" FROM "Tags" ORDER BY "Id"')
            .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) })), toLowerNet);
    }

    /** check: a check place, which is no usual place (#9). */
    get locations(): Spellings<PlaceName> {
        if (this.ofLocations === null) {
            const check = checkPlaces(this.db);
            this.ofLocations = new Spellings(all(this.db, 'SELECT "Id", "Name" FROM "Locations" ORDER BY "Id"')
                .map((r) => ({ name: String(r['Name']), check: check.has(int32(r['Id'], 'Id')) })), upperOrdinal);
        }
        return this.ofLocations;
    }

    /** The Ids of the templates that give SKUs; null while the module is off. */
    get itemTemplates(): ReadonlySet<number> | null {
        if (this.ofTemplates === undefined)
            this.ofTemplates = isOn(this.db) ? new Set(numberTemplates(this.db).filter((n) => n.kind === ITEM_NUMBER).map((n) => n.id)) : null;
        return this.ofTemplates;
    }

    /** Every number in use, in upper case (allNumbersInUse), and those given to addNumber since. */
    numbers(): ReadonlySet<string> {
        if (this.inUse === null) {
            this.inUse = allNumbersInUse(this.db);
            for (const number of this.given) this.inUse.add(number);
        }
        return this.inUse;
    }

    /** A number about to be saved, which can wait longer than the first numbers() (new-rows.ts). */
    addNumber(number: string): void {
        (this.inUse ?? this.given).add(upperOrdinal(number));
    }
}

/** Refuses the name of a new tag that is too long. */
export function checkTagLength({ t }: Pick<StockChange, 't'>, name: string): void {
    if (name.length > INDEXED_MAX) throw new Refused(t('A tag name can have at most {0} characters.', INDEXED_MAX));
}

/** The same for a condition (#455). */
export function checkConditionLength({ t }: Pick<StockChange, 't'>, name: string): void {
    if (name.length > INDEXED_MAX) throw new Refused(t('A condition name can have at most {0} characters.', INDEXED_MAX));
}

/** The same for a new category. */
export function checkCategoryLength({ t }: Pick<StockChange, 't'>, name: string): void {
    if (name.length > INDEXED_MAX) throw new Refused(t('A category name can have at most {0} characters.', INDEXED_MAX));
}

/** The Ids of the tags with these names, those that are not there yet made. Blank ones and repeated ones are left out. */
export function findOrCreateTags(change: StockChange, wanted: readonly string[], names = new Names(change.db)): number[] {
    const ids = new Map<string, number>();
    for (const name of wanted.map(trimNet)) {
        const lower = toLowerNet(name);
        if (name === '' || ids.has(lower)) continue;
        let tag = names.tags.find(name);
        if (tag === undefined) {
            checkTagLength(change, name);
            tag = { id: insert(change.db, 'INSERT INTO "Tags" ("Name") VALUES (?)', name), name };
            names.tags.add(tag);
        }
        ids.set(lower, tag.id);
    }
    return [...ids.values()];
}

/** Gives an item a tag it does not have. */
export const addItemTag = (change: StockChange, itemId: number, tagId: number): number =>
    run(change.db, 'INSERT INTO "InventoryItemTags" ("InventoryItemId", "TagId") VALUES (?, ?)', int(itemId), int(tagId));

/** Gives an item exactly these tags. */
export function setTags(change: StockChange, itemId: number, ids: readonly number[]): void {
    const { db } = change;
    const has = new Set(all(db, 'SELECT "TagId" FROM "InventoryItemTags" WHERE "InventoryItemId" = ? ORDER BY "TagId"', int(itemId)).map((r) => int32(r['TagId'], 'TagId')));
    const wanted = new Set(ids);
    for (const id of has)
        if (!wanted.has(id)) run(db, 'DELETE FROM "InventoryItemTags" WHERE "InventoryItemId" = ? AND "TagId" = ?', int(itemId), int(id));
    for (const id of wanted)
        if (!has.has(id)) addItemTag(change, itemId, id);
}

/** Whether another row of the table has this name, ignoring case; exceptId: the row that may have it. */
export function nameTaken(db: Db, table: 'Categories' | 'Tags' | 'Conditions', name: string, exceptId?: number): boolean {
    const wanted = toLowerNet(trimNet(name));
    return all(db, `SELECT "Id", "Name" FROM "${table}" -- any order`)
        .some((r) => int32(r['Id'], 'Id') !== exceptId && toLowerNet(trimNet(String(r['Name']))) === wanted);
}

/** Stores a category whose name has been checked; its Id. */
export function insertCategory(change: StockChange, name: string, color: string | null, names?: Names): number {
    const id = insert(change.db, 'INSERT INTO "Categories" ("Name", "Color", "LocationRequired") VALUES (?, ?, 0)', name, color);
    names?.addCategory({ id, name, locationRequired: false, templateId: null });
    return id;
}

/** The colour to store: none when blank, refused when it is not one of #rrggbb. */
export function colorToStore(change: StockChange, color: string | null): string | null {
    if (isBlank(color)) return null;
    const trimmed = trimNet(color!);
    if (!isColor(trimmed)) throw new Refused(change.t('Choose a color from the list.'));
    return trimmed;
}

/** Makes a category, refused without a name, when there is one with it, and with a colour that is none. */
export function createCategory(change: StockChange, name: string | null, color: string | null): { id: number; name: string; color: string | null } {
    if (isBlank(name)) throw new Refused(change.t('Category name is required.'));
    const trimmed = trimNet(name!);
    checkCategoryLength(change, trimmed);
    if (nameTaken(change.db, 'Categories', trimmed)) throw new Refused(change.t("A category named '{0}' already exists.", trimmed));
    const stored = colorToStore(change, color);
    return { id: insertCategory(change, trimmed, stored), name: trimmed, color: stored };
}
