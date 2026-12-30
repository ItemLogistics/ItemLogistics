// What the audit history (#236) stores of each table: every table and every column of the database is here, in the order of
// the database, so that a value of a changeset finds its column by its position. test/audit-tables.test.ts fails for a table
// or a column that is missing, until somebody decides whether it is recorded. The tables SQLite keeps behind the index of the
// search are not here (db/search-names.ts isBehindIndex): their changes are left out like those of the index (things.ts).

const N = (text: string): string => text;

/** What an entry is about: AuditEntries.EntityType. InventoryItem and User are the names the activity log has for them. */
export type Thing = 'InventoryItem' | 'Location' | 'Category' | 'Tag' | 'Condition' | 'NumberTemplate' | 'Client' | 'ClientMachine' | 'Vendor'
    | 'ProductMetadata' | 'User' | 'ApiKey' | 'WebhookEndpoint' | 'AppSetting' | 'PreparedOrder' | 'ClientService' | 'Software';

/**
 * A stored column whose value is not always stored, or not as it is:
 * - without-client: only in a row without a client, as a client is stored by Id only, never by name
 * - without-name: a note, but of a row with a client only that there is one if the client's name is in it. The app itself writes
 *   'Taken by ...' into the movement of a scanned list, in the language of whoever books it
 * - own-booking: the borrower's name, only in a record without a client that this very booking made. A deleted client leaves
 *   its name in its records, and a later copy or deletion of such a record would bring it back. Not of a part in a client's
 *   machine (#11): the machine stands there then, and its name often says whose it is. Of a prepared order for a client that is deleted
 *   by now (#454) only that there is one
 * - typed: not when the template gave a number away in the same transaction
 * - address: scheme, host and port only, as the rest of an address often holds a token
 * - known-key: only for settings known to be harmless; of any other one only that it changed
 */
export type Only = 'without-client' | 'without-name' | 'own-booking' | 'typed' | 'address' | 'known-key';

/**
 * label: stored, and called so where it is shown, beside the lines of the item itself: only its own stock is just "Quantity".
 * key: names the row or its thing, which every entry holds anyway.
 * secret: neither the value nor anything made from it is ever stored, only that it changed. skip: not stored.
 */
export type Column = { readonly label: string; readonly only?: Only } | 'key' | 'secret' | 'skip';

export interface Recorded {
    readonly thing: Thing;
    /** The column with the Id of the thing. With parent: with the Id of the row of that table, which leads to the thing. */
    readonly owner: string;
    readonly parent?: string;
    readonly columns: Readonly<Record<string, Column>>;
}

export interface LeftOut {
    /** Why its changes are in no entry */
    readonly leftOut: string;
}

const TOKENS = 'only hashes and times; the sign-in, sign-out or reset is an event of its own';
const WORKING = 'working data of the server, not of a person';
const SEARCH = 'the index of the full-text search, made from the other tables by the server; the change itself is recorded there';
const OWN = 'the server\'s own; an update is an event of its own';

export const TABLES: Readonly<Record<string, Recorded | LeftOut>> = {
    ActivityLogs: { leftOut: 'a summary of the same change; the names of its actions are read' },
    ApiKeys: {
        thing: 'ApiKey', owner: 'Id',
        columns: {
            Id: 'key', Name: { label: N('Name') }, KeyHash: 'secret', Prefix: { label: N('Start of the key') }, Enabled: { label: N('Enabled') },
            CreatedAt: { label: N('Created on') }, LastUsedAt: 'skip', RotatedAt: { label: N('Key rotated on') }, PreviousKeyHash: 'secret',
            PreviousKeyExpiresAt: { label: N('Old key valid until') },
        },
    },
    AppSettings: {
        thing: 'AppSetting', owner: 'Id',
        columns: { Id: 'key', Key: { label: N('Setting') }, Value: { label: N('Value'), only: 'known-key' }, UpdatedAt: 'skip' },
    },
    AuditCuts: { leftOut: OWN },
    AuditEntries: { leftOut: OWN },
    AuditValues: { leftOut: OWN },
    Categories: {
        thing: 'Category', owner: 'Id',
        columns: {
            Id: 'key', Name: { label: N('Name') }, Color: { label: N('Color') }, LocationRequired: { label: N('Items need a location') },
            NumberTemplateId: { label: N('Number template') }, HasSoftware: { label: N('Its devices can have software') },
        },
    },
    // Its only column leads to the location, and the row alone says that it is a check place, so the column is stored
    CheckPlaces: { thing: 'Location', owner: 'LocationId', columns: { LocationId: { label: N('Check place') } } },
    CheckRecords: {
        thing: 'InventoryItem', owner: 'CheckoutRecordId', parent: 'CheckoutRecords',
        columns: { CheckoutRecordId: 'key', LocationId: { label: N('Check place') } },
    },
    CheckoutRecords: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', CheckedOutBy: { label: N('Borrower'), only: 'own-booking' }, Quantity: { label: N('Quantity of the checkout') },
            CheckedOutAt: { label: N('Date Out') }, CheckedInAt: { label: N('Returned on') }, IsLost: { label: N('Lost') },
            Notes: { label: N('Notes') }, ClientId: { label: N('Client') }, JobNumber: { label: N('Job number') },
            WrittenOffAt: { label: N('Written off on') }, WrittenOffBy: { label: N('Written off by') },
            KitCheckoutId: { label: N('Checkout of the kit') }, UnitId: { label: N('Serial number') },
            InstalledInUnitId: { label: N('Installed in') }, InstalledInClientMachineId: { label: N('Installed in') }, ComesBack: { label: N('Comes back') },
            InstalledForClientId: { label: N('Comes back from') }, ServiceId: { label: N('Contract') },
        },
    },
    // A thing of its own (#11); the client it belongs to is in it by Id
    ClientMachines: {
        thing: 'ClientMachine', owner: 'Id',
        columns: {
            Id: 'key', ClientId: { label: N('Client') }, Name: { label: N('Machine') }, Number: { label: N('Serial number') }, NumberKey: 'skip',
            CreatedAt: { label: N('Created on') },
        },
    },
    // What is agreed with a client (#461). What it is called, its number and the notes can say something about a person, and are not kept here
    ClientServices: {
        thing: 'ClientService', owner: 'Id',
        columns: {
            Id: 'key', ClientId: { label: N('Client') }, Name: 'secret', Number: 'secret', StartsOn: { label: N('Start') }, EndsOn: { label: N('End') }, Notes: 'secret',
            CreatedAt: { label: N('Created on') }, UpdatedAt: 'skip',
        },
    },
    Clients: {
        thing: 'Client', owner: 'Id',
        columns: {
            Id: 'key', Number: { label: N('Customer number') }, FirstName: { label: N('First Name') }, LastName: { label: N('Last Name') },
            Phone: { label: N('Phone') }, Email: { label: N('Email') }, DateOfBirth: { label: N('Date of Birth') },
            Address: { label: N('Address') }, Notes: { label: N('Notes') }, CreatedAt: { label: N('Created on') }, UpdatedAt: 'skip',
        },
    },
    // The status an admin or a manager gives a piece with a serial number (#455)
    Conditions: { thing: 'Condition', owner: 'Id', columns: { Id: 'key', Name: { label: N('Name') }, Color: { label: N('Color') }, LocationId: { label: N('Standard location') } } },
    // Which software or licence is on a piece (#459)
    DeviceSoftware: {
        thing: 'InventoryItem', owner: 'UnitId', parent: 'ItemUnits',
        columns: { Id: 'key', SoftwareId: { label: N('Software') }, UnitId: { label: N('Serial number') }, CreatedAt: { label: N('Created on') } },
    },
    InventoryItemTags: {
        thing: 'InventoryItem', owner: 'InventoryItemId', columns: { InventoryItemId: 'key', TagId: { label: N('Tag') } },
    },
    // The three counters are left out, as the records of the same booking say it
    InventoryItems: {
        thing: 'InventoryItem', owner: 'Id',
        columns: {
            Id: 'key', Name: { label: N('Name') }, Quantity: { label: N('Quantity') }, Description: { label: N('Description') },
            Location: { label: N('Location') }, LocationRequired: { label: N('Location required') }, SKU: { label: N('SKU') },
            MinimumQuantity: { label: N('Minimum Quantity') }, ScanWarning: { label: N('Scan Warning') }, ExpiryDate: { label: N('Expiry Date') },
            CategoryId: { label: N('Category') }, IsPublic: { label: N('Shown in the public view') }, IsMetadataMatched: { label: N('Product matched') },
            SelectedMetadataId: { label: N('Product Metadata') }, CreatedAt: 'skip', UpdatedAt: 'skip', CreatedByUserId: { label: N('Created by') },
            ItemType: { label: N('Item Type') }, AllowPartial: { label: N('Partial kits allowed') }, CheckedOutCount: 'skip', LostCount: 'skip',
            OutForMaintenanceCount: 'skip',
        },
    },
    ItemCosts: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', UnitCost: { label: N('Unit Cost') }, PurchaseDate: { label: N('Purchase Date') },
            UsefulLifeMonths: { label: N('Useful life (months)') }, UpdatedAt: 'skip',
        },
    },
    ItemUnits: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', SerialNumber: { label: N('Serial number') }, SerialKey: 'skip', LocationId: { label: N('Location') },
            CreatedAt: { label: N('Created on') }, RetiredAt: { label: N('Removed on') }, LeftStock: { label: N('Taken out of the stock') },
            AssetNumber: { label: N('Additional number') }, AssetKey: 'skip', ConditionId: { label: N('Condition') },
        },
    },
    KitCheckouts: {
        thing: 'InventoryItem', owner: 'KitItemId',
        columns: {
            Id: 'key', KitItemId: 'key', CheckedOutBy: { label: N('Borrower'), only: 'without-client' }, Quantity: { label: N('Number of kits') },
            CheckedOutAt: { label: N('Date Out') }, CheckedInAt: { label: N('Returned on') }, IsLost: { label: N('Lost') },
            Notes: { label: N('Notes') }, ClientId: { label: N('Client') }, JobNumber: { label: N('Job number') },
            NeedsReconciliation: { label: N('To be reconciled') }, ReconciledAt: { label: N('Reconciled on') }, ServiceId: { label: N('Contract') },
        },
    },
    KitComponents: {
        thing: 'InventoryItem', owner: 'KitItemId',
        columns: { Id: 'key', KitItemId: 'key', ComponentItemId: { label: N('Item') }, Quantity: { label: N('Per Kit') } },
    },
    KitConsumableAllocations: {
        thing: 'InventoryItem', owner: 'KitCheckoutId', parent: 'KitCheckouts',
        columns: {
            Id: 'key', KitCheckoutId: 'key', ConsumableItemId: { label: N('Item') }, AllocatedQuantity: { label: N('Quantity taken along') },
            UsedQuantity: { label: N('Quantity used') }, ReconciledAt: { label: N('Reconciled on') },
        },
    },
    Locations: { thing: 'Location', owner: 'Id', columns: { Id: 'key', Name: { label: N('Name') }, ParentId: { label: N('Is in') } } },
    LookupCache: { leftOut: WORKING },
    MaintenanceSchedules: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', LastMaintainedDate: { label: N('Last Maintained') }, IntervalValue: { label: N('Service Every') },
            IntervalUnit: { label: N('Unit of the interval') }, Notes: { label: N('Maintenance Notes') }, UpdatedAt: 'skip',
        },
    },
    MaintenanceVisits: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', Quantity: { label: N('Quantity in maintenance') }, VendorId: { label: N('Vendor') },
            OutForMaintenanceAt: { label: N('Out for maintenance since') }, ReturnedAt: { label: N('Returned on') },
            Notes: { label: N('Maintenance Notes') },
        },
    },
    NodeState: { leftOut: WORKING },
    NotificationDeliveries: { leftOut: WORKING },
    Notifications: { leftOut: WORKING },
    NumberTemplates: {
        thing: 'NumberTemplate', owner: 'Id',
        columns: {
            Id: 'key', Kind: { label: N('Type') }, Prefix: { label: N('Start of the number') }, NextNumber: { label: N('Next number'), only: 'typed' },
            Digits: { label: N('Number of digits') },
        },
    },
    PasswordResetTokens: { leftOut: TOKENS },
    PreparedConsumables: {
        thing: 'PreparedOrder', owner: 'OrderId',
        columns: {
            Id: 'key', OrderId: 'key', InventoryItemId: { label: N('Item') }, Quantity: { label: N('Quantity set aside') }, HandedOver: { label: N('Quantity handed over') },
        },
    },
    // Who gets it can be the name of a client, which must not stay here when that one is deleted, and what is wanted can say it too (#454)
    PreparedOrders: {
        thing: 'PreparedOrder', owner: 'Id',
        columns: {
            Id: 'key', ClientId: { label: N('Client') }, ForName: 'secret', Wanted: 'secret', JobNumber: { label: N('Job number') }, LocationId: { label: N('Location') },
            ReviewOn: { label: N('Review on') }, ReadyAt: { label: N('Ready to hand over since') }, ReadyBy: { label: N('Marked as ready by') }, CreatedAt: { label: N('Created on') },
            CreatedBy: { label: N('Created by') }, HandedOverAt: { label: N('First handed over on') }, EndedAt: { label: N('Ended on') }, EndedBy: { label: N('Ended by') }, Outcome: { label: N('Outcome') },
        },
    },
    PreparedRecords: {
        thing: 'PreparedOrder', owner: 'OrderId',
        columns: { CheckoutRecordId: { label: N('Record of the item') }, OrderId: 'key', HandedOverAt: { label: N('Handed over on') } },
    },
    ProductMetadata: {
        thing: 'ProductMetadata', owner: 'Id',
        columns: {
            Id: 'key', Barcode: { label: N('Barcode') }, Source: { label: N('Source') }, Name: { label: N('Name') },
            Description: { label: N('Description') }, ImageUrl: { label: N('Product image') }, Brand: { label: N('Brand') },
            Category: { label: N('Category') }, Size: { label: N('Size') }, Weight: { label: N('Weight') }, FetchedAt: 'skip',
        },
    },
    SafetyDataSheets: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', Source: { label: N('Source') }, ChemicalName: { label: N('Chemical name') },
            Cid: { label: N('PubChem number') }, CasNumber: { label: N('CAS number') }, SignalWord: { label: N('Signal') },
            Pictograms: { label: N('Hazard pictograms') }, HazardStatements: { label: N('Hazard statements') },
            PrecautionaryStatements: { label: N('Precautionary statements') }, SdsUrl: { label: N('Link to the data sheet') },
            FetchedAt: { label: N('Fetched') },
        },
    },
    ScanRequests: { leftOut: WORKING },
    SchemaMigrations: { leftOut: OWN },
    SearchCheckouts: { leftOut: SEARCH },
    SearchItems: { leftOut: SEARCH },
    SearchLog: { leftOut: SEARCH },
    SearchQueue: { leftOut: SEARCH },
    SearchState: { leftOut: SEARCH },
    // The seals that were put on a piece (#460). TouchedAt only says whether an answer can still be taken back; what was done inside has entries of its own
    Seals: {
        thing: 'InventoryItem', owner: 'UnitId', parent: 'ItemUnits',
        columns: {
            Id: 'key', UnitId: { label: N('Serial number') }, Number: { label: N('Seal number') }, NumberKey: 'skip', SealedAt: { label: N('Sealed on') }, SealedBy: { label: N('Sealed by') },
            LookedAt: { label: N('Last looked at') }, LookedBy: { label: N('Looked at by') }, EndedAt: { label: N('Ended on') }, EndedBy: { label: N('Ended by') }, Outcome: { label: N('Outcome') },
            TouchedAt: 'skip',
        },
    },
    Sessions: { leftOut: TOKENS },
    // Software and licences on devices (#459). Notes are where people put keys and names of accounts too
    SoftwareEntries: {
        thing: 'Software', owner: 'Id',
        columns: {
            Id: 'key', Name: { label: N('Name') }, Version: { label: N('Version') }, Seats: { label: N('Seats') }, LicenceKey: 'secret', EndsOn: { label: N('End') },
            RemindDays: { label: N('Reminder (days before the end)') }, CheckEvery: { label: N('Repeat check every') }, CheckUnit: { label: N('Unit of the interval') },
            NextCheckOn: { label: N('Next check') }, CheckedOn: { label: N('Last checked on') }, CheckedBy: { label: N('Checked by') }, EndSeenFor: { label: N('No more reminder for the end on') },
            Notes: 'secret', CreatedAt: { label: N('Created on') }, UpdatedAt: 'skip',
        },
    },
    StockMovements: {
        thing: 'InventoryItem', owner: 'InventoryItemId',
        columns: {
            Id: 'key', InventoryItemId: 'key', ChangeType: { label: N('Action') }, Quantity: { label: N('Amount booked') }, Timestamp: { label: N('Date') },
            UserId: { label: N('User') }, Username: { label: N('Username') }, Notes: { label: N('Notes'), only: 'without-name' },
            JobNumber: { label: N('Job number') }, ClientId: { label: N('Client') }, UsedBy: { label: N('Used by'), only: 'without-client' }, KitCheckoutId: { label: N('Checkout of the kit') },
        },
    },
    Tags: { thing: 'Tag', owner: 'Id', columns: { Id: 'key', Name: { label: N('Name') } } },
    Users: {
        thing: 'User', owner: 'Id',
        columns: {
            Id: 'key', Username: { label: N('Username') }, FirstName: { label: N('First Name') }, LastName: { label: N('Last Name') },
            Email: { label: N('Email') }, PasswordHash: 'secret', Role: { label: N('Role') }, IsActive: { label: N('Active') },
            CreatedAt: { label: N('Created on') }, LastLoginAt: 'skip', SecurityStamp: 'secret',
            // Only how the app looks for this person, and any account could add entries without end by switching it
            AccentColor: 'skip',
        },
    },
    Vendors: {
        thing: 'Vendor', owner: 'Id',
        columns: {
            Id: 'key', Name: { label: N('Name') }, Phone: { label: N('Phone') }, Email: { label: N('Email') }, Address: { label: N('Address') },
            Notes: { label: N('Notes') }, CreatedAt: { label: N('Created on') }, UpdatedAt: 'skip',
        },
    },
    WebhookEndpoints: {
        thing: 'WebhookEndpoint', owner: 'Id',
        columns: {
            Id: 'key', Url: { label: N('Payload URL'), only: 'address' }, Events: { label: N('Events') }, Secret: 'secret',
            Enabled: { label: N('Enabled') }, CreatedAt: { label: N('Created on') }, LastStatus: 'skip', LastSentAt: 'skip',
        },
    },
};
