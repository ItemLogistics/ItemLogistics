// The tables every new database starts with, described once: sqlite.ts writes the description as SQLite text, postgres.ts as
// PostgreSQL text (so far only for schema/postgres/current.sql). The first migration (../migrations.ts) makes them. Databases
// have them now, so this description does not change any more: a change of a table is a migration of its own.
//   - The columns stay in this order: the audit history reads the values of a row by position (audit/tables.ts).
//   - Links are declared in SQLite, where they are switched off while the app runs and only checked by the migrator. PostgreSQL gets
//     none, so that both behave the same; linksOf gives them for a check there.
//   - The triggers are in audit-triggers.ts and search.ts, and so are the three tables of the full-text search.
/** ms: a time in milliseconds. flag: 0 or 1, a number in both databases, as the statements compare it with 0 and 1. */
export type Kind = 'int' | 'ms' | 'flag' | 'text';
/** What happens to a row when the one it names is deleted; none: nothing. */
export type OnDelete = 'cascade' | 'set null' | 'restrict';

export interface Column {
    readonly name: string;
    readonly kind: Kind;
    /** Whether it may be NULL. */
    readonly empty: boolean;
    /** The value when none is given. */
    readonly initial?: number;
    /**
     * The key of the table. counted: the database gives the number and never gives one twice; reused: SQLite may give the number of
     * a deleted row again; given: the app always writes the value.
     */
    readonly key?: 'counted' | 'reused' | 'given';
    /** The table whose Id it holds. */
    readonly to?: string;
    readonly onDelete?: OnDelete;
}

export interface Table {
    readonly name: string;
    readonly columns: readonly Column[];
    /** A key of several columns. */
    readonly key?: readonly string[];
}

export interface Index {
    readonly name: string;
    readonly table: string;
    readonly columns: readonly string[];
    readonly unique?: boolean;
    /** Compares A to Z as a to z, and no other letters. */
    readonly anyCase?: boolean;
    /** A condition that both databases read the same way. */
    readonly where?: string;
}

/** A name in double quotes. */
export const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

type More = Pick<Column, 'initial' | 'key'>;
const columns = (empty: boolean) => ({
    text: (name: string, more: More = {}): Column => ({ name, kind: 'text', empty, ...more }),
    int: (name: string, more: More = {}): Column => ({ name, kind: 'int', empty, ...more }),
    flag: (name: string, more: More = {}): Column => ({ name, kind: 'flag', empty, ...more }),
    ms: (name: string): Column => ({ name, kind: 'ms', empty }),
    link: (name: string, to: string, onDelete?: OnDelete, more: More = {}): Column => ({ name, kind: 'int', empty, to, ...(onDelete && { onDelete }), ...more }),
});
const { text, int, flag, ms, link } = columns(false);
/** The same columns, but they may be NULL. */
const may = columns(true);
const id = int('Id', { key: 'counted' });
const GIVEN = { key: 'given' } as const;

export const TABLES: readonly Table[] = [
    { name: 'ActivityLogs', columns: [id, may.int('UserId'), text('Username'), text('Action'), may.text('EntityType'), may.int('EntityId'), may.text('Details'), text('Timestamp')] },
    {
        name: 'ApiKeys',
        columns: [id, text('Name'), text('KeyHash'), text('Prefix'), flag('Enabled'), text('CreatedAt'), may.text('LastUsedAt'), may.text('RotatedAt'),
            may.text('PreviousKeyHash'), may.text('PreviousKeyExpiresAt')],
    },
    { name: 'AppSettings', columns: [id, text('Key'), may.text('Value'), text('UpdatedAt')] },
    // Where old entries were deleted. A later cut deletes the entry of an earlier one too, so EntryId is no link; the trigger wants the entry
    { name: 'AuditCuts', columns: [id, int('EntryId'), text('StartHash'), int('LastId'), text('LastHash'), int('Entries'), text('At')] },
    // One line of the history. ValuesHash and Hash chain it to the one before; TakenFrom marks a line a restore took over
    {
        name: 'AuditEntries',
        columns: [id, text('At'), int('Batch'), may.int('UserId'), may.text('Username'), text('Origin'), may.int('ApiKeyId'), may.text('ApiKeyName'), text('Action'),
            may.text('EntityType'), may.int('EntityId'), may.text('ValuesHash'), may.text('TakenFrom'), text('Hash')],
    },
    // The old and new values of a line as JSON, apart so that they can go while the line stays
    { name: 'AuditValues', columns: [link('EntryId', 'AuditEntries', undefined, GIVEN), text('Data')] },
    { name: 'Categories', columns: [id, text('Name'), may.text('Color'), flag('LocationRequired'), may.int('NumberTemplateId')] },
    { name: 'CheckPlaces', columns: [link('LocationId', 'Locations', 'cascade', GIVEN)] },
    { name: 'CheckRecords', columns: [link('CheckoutRecordId', 'CheckoutRecords', 'cascade', GIVEN), may.link('LocationId', 'Locations', 'set null')] },
    {
        name: 'CheckoutRecords',
        columns: [id, int('InventoryItemId'), text('CheckedOutBy'), int('Quantity'), text('CheckedOutAt'), may.text('CheckedInAt'), flag('IsLost'), may.text('Notes'),
            may.int('ClientId'), may.text('JobNumber'), may.text('WrittenOffAt'), may.text('WrittenOffBy'), may.link('KitCheckoutId', 'KitCheckouts', 'cascade'),
            may.link('UnitId', 'ItemUnits', 'set null'), may.link('InstalledInUnitId', 'ItemUnits'), may.link('InstalledInClientMachineId', 'ClientMachines'),
            // No link on purpose: the client a part was installed for can be deleted
            may.flag('ComesBack'), may.int('InstalledForClientId')],
    },
    { name: 'ClientMachines', columns: [id, link('ClientId', 'Clients'), text('Name'), text('Number'), text('NumberKey'), text('CreatedAt')] },
    {
        name: 'Clients',
        columns: [id, may.text('Number'), text('FirstName'), may.text('LastName'), may.text('Phone'), may.text('Email'), may.text('DateOfBirth'), may.text('Address'),
            may.text('Notes'), text('CreatedAt'), text('UpdatedAt')],
    },
    { name: 'InventoryItemTags', columns: [link('InventoryItemId', 'InventoryItems', 'cascade'), link('TagId', 'Tags', 'cascade')], key: ['InventoryItemId', 'TagId'] },
    {
        name: 'InventoryItems',
        columns: [id, text('Name'), int('Quantity'), may.text('Description'), may.text('Location'), flag('LocationRequired'), may.text('SKU'), int('MinimumQuantity'),
            may.text('ScanWarning'), may.text('ExpiryDate'), may.link('CategoryId', 'Categories', 'set null'), flag('IsPublic'), flag('IsMetadataMatched'),
            may.link('SelectedMetadataId', 'ProductMetadata', 'set null'), text('CreatedAt'), text('UpdatedAt'), int('CreatedByUserId'), int('ItemType'),
            may.flag('AllowPartial'), may.int('CheckedOutCount'), may.int('LostCount'), may.int('OutForMaintenanceCount')],
    },
    {
        name: 'ItemCosts',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), text('UnitCost'), may.text('PurchaseDate'), may.int('UsefulLifeMonths'), text('UpdatedAt')],
    },
    {
        name: 'ItemUnits',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), text('SerialNumber'), text('SerialKey'), may.link('LocationId', 'Locations', 'set null'),
            text('CreatedAt'), may.text('RetiredAt'), flag('LeftStock', { initial: 0 })],
    },
    {
        name: 'KitCheckouts',
        columns: [id, int('KitItemId'), text('CheckedOutBy'), int('Quantity'), text('CheckedOutAt'), may.text('CheckedInAt'), flag('IsLost'), may.text('Notes'),
            may.int('ClientId'), may.text('JobNumber'), flag('NeedsReconciliation'), may.text('ReconciledAt')],
    },
    { name: 'KitComponents', columns: [id, link('KitItemId', 'InventoryItems', 'cascade'), link('ComponentItemId', 'InventoryItems', 'restrict'), int('Quantity')] },
    {
        name: 'KitConsumableAllocations',
        columns: [id, link('KitCheckoutId', 'KitCheckouts', 'cascade'), int('ConsumableItemId'), int('AllocatedQuantity'), int('UsedQuantity'), may.text('ReconciledAt')],
    },
    { name: 'Locations', columns: [id, text('Name'), may.link('ParentId', 'Locations', 'set null')] },
    {
        name: 'LookupCache',
        columns: [text('Service'), text('Query'), int('Version'), text('Outcome'), may.text('Result'), text('FetchedAt'), text('ExpiresAt')],
        key: ['Service', 'Query'],
    },
    {
        name: 'MaintenanceSchedules',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), may.text('LastMaintainedDate'), int('IntervalValue'), int('IntervalUnit'), may.text('Notes'), text('UpdatedAt')],
    },
    {
        name: 'MaintenanceVisits',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), int('Quantity'), may.link('VendorId', 'Vendors', 'set null'), text('OutForMaintenanceAt'),
            may.text('ReturnedAt'), may.text('Notes')],
    },
    { name: 'NodeState', columns: [text('Key', GIVEN), text('Value')] },
    {
        name: 'NotificationDeliveries',
        columns: [id, int('NotificationId'), text('Key'), text('Channel'), text('Target'), may.int('Recipient'), may.text('GroupKey'), may.text('Body'), text('State'),
            int('Attempts', { initial: 0 }), ms('NextAt'), ms('NotAfter'), may.text('ClaimToken'), may.ms('LeaseUntil'), ms('CreatedAt'), may.ms('DoneAt'), may.text('LastResult')],
    },
    { name: 'Notifications', columns: [id, text('Kind'), text('Name'), text('Payload'), ms('CreatedAt')] },
    { name: 'NumberTemplates', columns: [id, int('Kind'), text('Prefix'), int('NextNumber'), int('Digits')] },
    { name: 'PasswordResetTokens', columns: [id, link('UserId', 'Users', 'cascade'), text('TokenHash'), text('ExpiresAt'), text('CreatedAt'), may.text('UsedAt')] },
    {
        name: 'ProductMetadata',
        columns: [id, text('Barcode'), text('Source'), text('Name'), may.text('Description'), may.text('ImageUrl'), may.text('Brand'), may.text('Category'), may.text('Size'),
            may.text('Weight'), text('FetchedAt')],
    },
    {
        name: 'SafetyDataSheets',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), text('Source'), text('ChemicalName'), may.text('Cid'), may.text('CasNumber'), may.text('SignalWord'),
            may.text('Pictograms'), may.text('HazardStatements'), may.text('PrecautionaryStatements'), may.text('SdsUrl'), text('FetchedAt')],
    },
    { name: 'ScanRequests', columns: [id, int('UserId'), text('RequestId'), text('CreatedAt'), text('Result'), flag('Discarded')] },
    { name: 'SchemaMigrations', columns: [text('Id', GIVEN), text('AppliedAt')] },
    // The rows of the search that are no longer right, and which of its parts are kept, by which version of the app's rules
    { name: 'SearchQueue', columns: [int('Id', { key: 'reused' }), text('Part'), text('Kind'), int('Of')] },
    { name: 'SearchState', columns: [text('Part', GIVEN), int('Version')] },
    {
        name: 'Sessions',
        columns: [text('Id', GIVEN), link('UserId', 'Users', 'cascade'), text('UserCreatedAt'), text('Stamp'), flag('Persistent'), ms('CreatedAt'), ms('ExpiresAt'),
            ms('RenewedAt'), may.ms('EndedAt')],
    },
    {
        name: 'StockMovements',
        columns: [id, link('InventoryItemId', 'InventoryItems', 'cascade'), text('ChangeType'), int('Quantity'), text('Timestamp'), may.int('UserId'), may.text('Username'),
            may.text('Notes'), may.text('JobNumber'), may.int('ClientId'), may.text('UsedBy'), may.int('KitCheckoutId')],
    },
    { name: 'Tags', columns: [id, text('Name')] },
    {
        name: 'Users',
        columns: [id, text('Username'), may.text('FirstName'), may.text('LastName'), may.text('Email'), text('PasswordHash'), int('Role'), flag('IsActive'), text('CreatedAt'),
            may.text('LastLoginAt'), may.text('SecurityStamp'), may.text('AccentColor')],
    },
    { name: 'Vendors', columns: [id, text('Name'), may.text('Phone'), may.text('Email'), may.text('Address'), may.text('Notes'), text('CreatedAt'), text('UpdatedAt')] },
    {
        name: 'WebhookEndpoints',
        columns: [id, text('Url'), text('Events'), may.text('Secret'), flag('Enabled'), text('CreatedAt'), may.text('LastStatus'), may.text('LastSentAt')],
    },
];

type Rest = Partial<Pick<Index, 'name' | 'anyCase' | 'where'>>;
/** An index has the name of its table and columns, unless another has it already: some statements name their index. */
const index = (table: string, names: string, rest: Rest = {}): Index => ({ name: `IX_${table}_${names.replaceAll(' ', '_')}`, table, columns: names.split(' '), ...rest });
const unique = (table: string, names: string, rest: Rest = {}): Index => ({ ...index(table, names, rest), unique: true });

export const INDEXES: readonly Index[] = [
    index('ActivityLogs', 'Timestamp'),
    unique('ApiKeys', 'KeyHash'),
    unique('AppSettings', 'Key'),
    index('AuditEntries', 'At'),
    index('AuditEntries', 'EntityType EntityId At'),
    // For the trigger of AuditValues, which looks for a later one of these for each entry whose values go
    index('AuditEntries', 'EntityType EntityId', { name: 'IX_AuditEntries_Erased', where: `"Action" = 'ValuesErased'` }),
    index('AuditEntries', 'UserId At'),
    unique('Categories', 'Name'),
    index('CheckRecords', 'LocationId'),
    index('CheckoutRecords', 'InstalledInClientMachineId', { where: '"InstalledInClientMachineId" IS NOT NULL' }),
    index('CheckoutRecords', 'InstalledInUnitId', { where: '"InstalledInUnitId" IS NOT NULL' }),
    index('CheckoutRecords', 'InventoryItemId'),
    index('CheckoutRecords', 'KitCheckoutId'),
    index('CheckoutRecords', 'UnitId'),
    // A piece is out only once
    unique('CheckoutRecords', 'UnitId', { name: 'IX_CheckoutRecords_UnitId_Open', where: '"UnitId" IS NOT NULL AND ("CheckedInAt" IS NULL OR "IsLost" <> 0)' }),
    unique('ClientMachines', 'ClientId NumberKey'),
    index('ClientMachines', 'NumberKey'),
    index('Clients', 'Number', { anyCase: true }),
    index('InventoryItemTags', 'TagId'),
    index('InventoryItems', 'CategoryId'),
    index('InventoryItems', 'SKU', { anyCase: true }),
    index('InventoryItems', 'SelectedMetadataId'),
    unique('ItemCosts', 'InventoryItemId'),
    unique('ItemUnits', 'InventoryItemId SerialKey'),
    index('ItemUnits', 'LocationId'),
    index('ItemUnits', 'SerialKey'),
    index('KitCheckouts', 'KitItemId'),
    index('KitComponents', 'ComponentItemId'),
    index('KitComponents', 'KitItemId'),
    index('KitConsumableAllocations', 'ConsumableItemId'),
    index('KitConsumableAllocations', 'KitCheckoutId'),
    unique('Locations', 'Name'),
    index('Locations', 'ParentId'),
    index('LookupCache', 'ExpiresAt'),
    unique('MaintenanceSchedules', 'InventoryItemId'),
    index('MaintenanceVisits', 'InventoryItemId'),
    index('MaintenanceVisits', 'VendorId'),
    index('NotificationDeliveries', 'DoneAt'),
    unique('NotificationDeliveries', 'NotificationId Channel Target'),
    index('NotificationDeliveries', 'State Channel Target Id'),
    index('Notifications', 'CreatedAt'),
    unique('PasswordResetTokens', 'TokenHash'),
    index('PasswordResetTokens', 'UserId'),
    index('ProductMetadata', 'Barcode'),
    index('SafetyDataSheets', 'InventoryItemId'),
    index('ScanRequests', 'CreatedAt'),
    unique('ScanRequests', 'UserId RequestId'),
    index('SearchQueue', 'Part'),
    index('Sessions', 'EndedAt'),
    index('Sessions', 'ExpiresAt'),
    index('Sessions', 'UserId'),
    index('StockMovements', 'InventoryItemId'),
    index('StockMovements', 'Timestamp'),
    unique('Tags', 'Name'),
    unique('Users', 'Username'),
];

/** The id of the start in SchemaMigrations. The v keeps the ids of ItemLogistics 1.0 and later apart from those before it. */
export const START_ID = 'v0001_start';

/** The rows every new database has, besides the one in SchemaMigrations; the same text in both databases. */
export const START_ROWS: readonly string[] = [`INSERT INTO "NodeState" ("Key", "Value") VALUES ('notify.expanded-to', '0')`];

export interface Link {
    readonly table: string;
    readonly column: string;
    readonly to: string;
    readonly onDelete?: OnDelete;
}

/** Every column that holds the Id of another table. */
export const linksOf = (tables: readonly Table[] = TABLES): Link[] => tables.flatMap(({ name, columns }) => columns.filter((c) => c.to !== undefined)
    .map((c) => ({ table: name, column: c.name, to: c.to!, ...(c.onDelete && { onDelete: c.onDelete }) })));

/** The text of a start schema, one statement each without its semicolon; they run in the order of the four parts. */
export interface StartText {
    readonly tables: readonly string[];
    readonly indexes: readonly string[];
    /** With PostgreSQL each trigger comes after its function. */
    readonly triggers: readonly string[];
    readonly rows: readonly string[];
}
