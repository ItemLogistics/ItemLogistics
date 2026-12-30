// The kinds the report of the audit history (#236) can be narrowed down to: every entry has exactly one, by its action where the
// action says more than the thing (a booking of an item, a file with data), else by the thing it is about.
import { TABLES, type Thing } from '../../audit/tables.ts';

export const KINDS = ['stock', 'items', 'catalogue', 'clients', 'accounts', 'settings', 'data', 'server'] as const;
export type Kind = (typeof KINDS)[number];

const THINGS: Readonly<Record<Thing | 'Server', Kind>> = {
    InventoryItem: 'items', Location: 'catalogue', Category: 'catalogue', Tag: 'catalogue', Condition: 'catalogue', NumberTemplate: 'catalogue', ProductMetadata: 'catalogue',
    Client: 'clients', ClientMachine: 'clients', ClientService: 'clients', Vendor: 'clients', User: 'accounts', ApiKey: 'settings', WebhookEndpoint: 'settings', AppSetting: 'settings',
    PreparedOrder: 'stock', Software: 'catalogue', Server: 'server',
};

/** What is done with the stock of an item; about any other thing these actions say nothing of the kind. */
const BOOKINGS: ReadonlySet<string> = new Set([
    'CheckOut', 'CheckIn', 'CheckInUndone', 'CheckStart', 'CheckDone', 'Lost', 'Found', 'WriteOff', 'Consume', 'Restock', 'LocationChanged',
    'KitCheckOut', 'KitCheckIn', 'KitLost', 'KitReconcile', 'MaintenanceOut', 'MaintenanceReturn', 'PartIn', 'PartOut',
    'UnitLinked', 'UnitAdded', 'UnitRemoved', 'UnitRenamed', 'UnitRestored', 'UnitMoved', 'AssetNumberChanged', 'ConditionChanged', 'SetAside', 'PutBack', 'HandedOver',
    'SealPut', 'SealBroken', 'SealOpened', 'SealIntactAgain', 'SealWrongNumber',
]);
const EVENTS: ReadonlyMap<string, Kind> = new Map([
    ...['Login', 'SignedOut', 'SignInFailed', 'PasswordResetRequested'].map((action) => [action, 'accounts'] as const),
    ...['Exported', 'BackupDownloaded', 'BackupRestored'].map((action) => [action, 'data'] as const),
    ...['CertificateChanged', 'TestSent'].map((action) => [action, 'settings'] as const),
    ['ItemsImported', 'items'], ['ClientsImported', 'clients'], ['LookupCacheCleared', 'catalogue'], ['LicenceKeyShown', 'catalogue'],
]);

/** A type that is no thing of ours is the name of a table whose row led to none (audit/things.ts), or of another release. */
function kindOfType(type: string): Kind {
    if (Object.hasOwn(THINGS, type)) return THINGS[type as Thing];
    const table = Object.hasOwn(TABLES, type) ? TABLES[type] : undefined;
    return table !== undefined && 'columns' in table ? THINGS[table.thing] : 'server';
}

export const kindOf = ({ action, type }: { readonly action: string; readonly type: string | null }): Kind =>
    EVENTS.get(action) ?? (type === 'InventoryItem' && BOOKINGS.has(action) ? 'stock' : type === null ? 'server' : kindOfType(type));
