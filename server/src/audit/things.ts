// What a changed row is about, for the audit history (#236): the item of a loan, the kit of an allocation. An update holds only
// its key and the changed columns, and a deletion takes parent and child in one transaction, so what a row does not say itself is
// looked up, first among the rows the transaction added or deleted, then in the database. It must be asked inside the
// transaction: the names it reads may be gone later.
import { isBehindIndex } from '../db/search-names.ts';
import { get, ident, int, type Db } from '../db/db.ts';
import { labelOf } from '../stock/software-label.ts';
import type { Change, Value } from './changeset.ts';
import { TABLES, type Recorded, type Thing } from './tables.ts';

/** The columns of ActivityLogs, whose lines are not recorded, but say what a change is called. */
export const LOG_COLUMNS = ['Id', 'UserId', 'Username', 'Action', 'EntityType', 'EntityId', 'Details', 'Timestamp'];

/** The key of a table that has no Id. */
const KEYS: Readonly<Record<string, readonly string[]>> = {
    CheckPlaces: ['LocationId'], CheckRecords: ['CheckoutRecordId'], InventoryItemTags: ['InventoryItemId', 'TagId'],
    PreparedRecords: ['CheckoutRecordId'],
};
const ID = ['Id'];
export const keyOf = (table: string): readonly string[] => KEYS[table] ?? ID;

/**
 * The column that names a row. A client and its machine are known by their number: their names are nowhere but in the values about them.
 * So is a prepared order, whose number is its Id, and what is agreed with a client, whose own number is not kept (tables.ts).
 */
export const NAMES: Readonly<Record<string, string>> = {
    ApiKeys: 'Name', AppSettings: 'Key', Categories: 'Name', ClientMachines: 'Number', Clients: 'Number', ClientServices: 'Id', Conditions: 'Name', InventoryItems: 'Name',
    ItemUnits: 'SerialNumber', Locations: 'Name', NumberTemplates: 'Prefix', PreparedOrders: 'Id', ProductMetadata: 'Name', Seals: 'Number', SoftwareEntries: 'Name', Tags: 'Name', Users: 'Username', Vendors: 'Name', WebhookEndpoints: 'Url',
};

/** The columns with the Id of a row whose name is stored beside it. A client, its machines and contracts, an account and a checkout are stored by Id only. */
export const NAMED: Readonly<Record<string, string>> = {
    CategoryId: 'Categories', ComponentItemId: 'InventoryItems', ConditionId: 'Conditions', ConsumableItemId: 'InventoryItems', InstalledInUnitId: 'ItemUnits', LocationId: 'Locations',
    NumberTemplateId: 'NumberTemplates', ParentId: 'Locations', SelectedMetadataId: 'ProductMetadata', SoftwareId: 'SoftwareEntries', TagId: 'Tags', UnitId: 'ItemUnits',
    VendorId: 'Vendors',
};

const names = (table: string): readonly string[] => {
    const listed = TABLES[table]!;
    return 'columns' in listed ? Object.keys(listed.columns) : table === 'ActivityLogs' ? LOG_COLUMNS : [];
};
const POSITIONS = new Map(Object.keys(TABLES).map((table) => [table, new Map(names(table).map((name, i) => [name, i]))]));

/** The columns this release knows of a table, in their order; none of one that is left out, undefined for one that is not in the list. */
export const columnsKnown = (table: string): readonly string[] | undefined => (Object.hasOwn(TABLES, table) ? names(table) : undefined);

/** The table of each thing itself, not of what belongs to it. */
export const OWN_TABLE = new Map(Object.entries(TABLES).flatMap(([table, listed]) =>
    ('columns' in listed && listed.owner === 'Id' ? [[listed.thing as string, table] as const] : [])));

/**
 * What the list says of the table of a change; null when it is left out. A table that is not in the list, or has other columns,
 * throws: its values would be read by the wrong names, and a secret could be stored. Those of a later release are put right before (newer.ts).
 */
export function recordedAs({ table, old, new: added }: Change): Recorded | null {
    if (isBehindIndex(table)) return null;
    const listed = TABLES[table];
    if (listed === undefined) throw new Error(`The audit history does not know the table ${table}`);
    const known = POSITIONS.get(table)!.size;
    if (known > 0 && known !== (old ?? added)!.length) throw new Error(`The audit history does not know the columns of ${table}`);
    return 'columns' in listed ? listed : null;
}

/** The value of a column before or after the change; undefined when the change does not hold it. */
export const valueOf = (change: Change, side: 'old' | 'new', column: string): Value => change[side]?.[POSITIONS.get(change.table)!.get(column)!];
/** The value of a column that names the row or did not change. */
const standing = (change: Change, column: string): Value => {
    const now = valueOf(change, 'new', column);
    return now === undefined ? valueOf(change, 'old', column) : now;
};
export const keyValues = (change: Change): Value[] => keyOf(change.table).map((column) => standing(change, column));

/** An Id, also read as text; null for everything that is none, as a column of SQLite can hold anything. */
export function idOf(value: Value): number | null {
    const id = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
    return typeof id === 'number' && Number.isSafeInteger(id) ? id : null;
}

/** A thing: type is the name of the table when a row leads to none, and the id is null then. */
export interface Subject {
    readonly type: Thing | (string & {});
    readonly id: number | null;
}

export class Rows {
    readonly #db: Db;
    /** The rows this transaction added or deleted, by table and key */
    readonly #whole = new Map<string, Change>();
    readonly #read = new Map<string, Value>();

    constructor(db: Db, changes: readonly Change[]) {
        this.#db = db;
        for (const change of changes)
            if (change.op !== 'update' && keyOf(change.table).length === 1) this.#whole.set(`${change.table} ${String(keyValues(change)[0])}`, change);
    }

    /** A column of the row with this key; undefined when there is no such row, neither deleted now nor in the database. */
    #column(table: string, key: Value, column: string): Value {
        // No key of ours is made of bytes
        if (key === undefined || key === null || key instanceof Uint8Array) return undefined;
        const whole = this.#whole.get(`${table} ${String(key)}`);
        if (whole !== undefined) return standing(whole, column);
        const asked = `${table} ${column} ${String(key)}`;
        if (!this.#read.has(asked)) {
            // As text: node:sqlite throws for a number beyond 2^53
            const row = get(this.#db, `SELECT CAST(${ident(column)} AS TEXT) AS "Value" FROM ${ident(table)} WHERE ${ident(keyOf(table)[0]!)} = ? -- any order`,
                typeof key === 'number' && Number.isSafeInteger(key) ? int(key) : key);
            this.#read.set(asked, row === undefined ? undefined : row['Value'] as string | null);
        }
        return this.#read.get(asked);
    }

    /** A column of another row, as it is now; undefined when there is none. */
    of(table: string, key: Value, column: string): Value {
        return this.#column(table, key, column);
    }

    /** A column of a changed row, also one that did not change. */
    current(change: Change, column: string): Value {
        const value = standing(change, column);
        return value === undefined ? this.#column(change.table, keyValues(change)[0], column) : value;
    }

    /** The thing a row belongs to; null when nothing leads to one, as with a row whose parent was gone before. */
    subject(change: Change, listed: Recorded): Subject | null {
        const owner = this.current(change, listed.owner), { parent } = listed;
        const id = idOf(parent === undefined ? owner : this.#column(parent, owner, (TABLES[parent] as Recorded).owner));
        return id === null ? null : { type: listed.thing, id };
    }

    /** What the row of a table is called now, or was when this transaction deleted it; null when it has no name. Software has its version behind its name. */
    name(table: string, id: Value): string | null {
        const column = NAMES[table], name = column === undefined ? undefined : this.#column(table, id, column);
        if (name === undefined || name === null) return null;
        const version = table === 'SoftwareEntries' ? this.#column(table, id, 'Version') ?? null : null;
        return labelOf(String(name), version === null ? null : String(version));
    }
}
