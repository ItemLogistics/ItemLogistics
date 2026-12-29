// Helpers of the report tests (reports-*.test.ts, activity-log.test.ts, #65 step 9): a database file of this release
// (current.sql, the file the migrator's tests compare with) and rows in it as EF writes them.
import { efDate, insert, int, run, type Db } from '../src/db/db.ts';
import { pageTexts, type PageTexts } from '../src/pages/texts.ts';
import { accessTo, execute, type At } from './any-db.ts';
import { open, signinDb } from './signin-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

export type Values = Readonly<Record<string, string | number | null>>;
export interface Seed {
    readonly file: At;
    /** Adds a row with the table's defaults; its Id, for the tags of an item nothing. */
    add(table: keyof typeof DEFAULTS, row: Values): number;
    /** Many rows in one transaction. */
    addAll(table: keyof typeof DEFAULTS, rows: readonly Values[]): void;
    run(sql: string): void;
    /** Reads as a report does: in one read transaction. */
    read<T>(body: (db: Db) => T | Promise<T>): Promise<T>;
}

const MADE = '2026-01-01 00:00:00';
const DEFAULTS = {
    InventoryItems: { Quantity: 0, LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: MADE, UpdatedAt: MADE, CreatedByUserId: 1, ItemType: 0 },
    Categories: { LocationRequired: 0 },
    Tags: {},
    InventoryItemTags: {},
    KitComponents: { Quantity: 1 },
    KitCheckouts: { CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: MADE, IsLost: 0, NeedsReconciliation: 0 },
    KitConsumableAllocations: { UsedQuantity: 0 },
    CheckoutRecords: { CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: MADE, IsLost: 0 },
    StockMovements: { ChangeType: 'Consume', Quantity: 1, Timestamp: MADE },
    Clients: { CreatedAt: MADE, UpdatedAt: MADE },
    Vendors: { CreatedAt: MADE, UpdatedAt: MADE },
    Locations: {},
    ItemUnits: { CreatedAt: MADE, LeftStock: 0 },
    ClientMachines: { CreatedAt: MADE },
    ClientServices: { CreatedAt: MADE, UpdatedAt: MADE },
    SoftwareEntries: { CreatedAt: MADE, UpdatedAt: MADE },
    DeviceSoftware: { CreatedAt: MADE },
    MaintenanceSchedules: { IntervalValue: 0, IntervalUnit: 1, UpdatedAt: MADE },
    MaintenanceVisits: { Quantity: 1, OutForMaintenanceAt: MADE },
    ActivityLogs: { Username: 'sam', Action: 'Created', Timestamp: MADE },
    AppSettings: { UpdatedAt: MADE },
    Users: { PasswordHash: 'x', IsActive: 1, CreatedAt: MADE },
} as const satisfies Record<string, Values>;

const REUSABLE = 1;
export const KIT = 2;
/** A reusable item with its counts, as EF writes one. */
export const reusable = (name: string, more: Values = {}): Values =>
    ({ Name: name, ItemType: REUSABLE, CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0, ...more });

export function reportDb(t: { after(fn: () => void): void }): Seed {
    const file = signinDb(t);
    const within = <T>(body: (db: Db) => T): T => {
        const db = open(file);
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    const add = (db: Db, table: keyof typeof DEFAULTS, row: Values): number => {
        const all: Values = { ...DEFAULTS[table], ...row };
        const names = Object.keys(all);
        return (table === 'InventoryItemTags' ? run : insert)(db, `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
            ...names.map((n) => (typeof all[n] === 'number' ? int(all[n]) : all[n]!)));
    };
    return {
        file,
        add: (table, row) => within((db) => add(db, table, row)),
        addAll: (table, rows) => within((db) => {
            execute(db, 'BEGIN');
            for (const row of rows) add(db, table, row);
            execute(db, 'COMMIT');
        }),
        run: (sql) => within((db) => execute(db, sql)),
        read: (body) => accessTo(file).readPaged(async (db) => body(db)),
    };
}

/** A time as EF writes it. */
export const at = (ms: number): string => efDate(new Date(ms));
export const LANGUAGES = ['en', 'de'] as const;
export const textsOf = (lang: string): PageTexts => pageTexts(repositoryTexts(), lang);

/** How often the event loop came round while the work ran. */
export async function rounds(work: () => Promise<unknown>): Promise<number> {
    let count = 0, on = true;
    const tick = (): void => {
        count++;
        if (on) setImmediate(tick);
    };
    setImmediate(tick);
    await work();
    on = false;
    return count;
}
