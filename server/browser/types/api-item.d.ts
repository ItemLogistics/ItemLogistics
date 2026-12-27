// What the server says about items: their status, checkouts, pieces with a serial number, machines and kits
// (server/src/stock, server/src/modules/stock). A time is ISO text in UTC, a date without a time is yyyy-MM-dd.

/** 0 consumable, 1 reusable, 2 kit: in the status, in lists and in what a scan finds. */
type ItemTypeNumber = 0 | 1 | 2;
/** The same by name: in the view of an item and in its edit window. */
type ItemTypeName = 'Consumable' | 'Reusable' | 'Kit';

interface ItemTag {
    id: number;
    name: string;
}

/** A piece with a serial number, as far as a list or a checkout names it. */
interface UnitName {
    id: number;
    serialNumber: string;
}

/** Where something is: its place and the ones around that, the nearest first. */
interface PlaceNames {
    location?: string | null;
    locationIn?: string[];
}

/** The machine a part is in, and where that is. */
interface InstalledIn {
    /** An own machine; itemId only while it is there and has its number */
    unitId?: number;
    itemId?: number;
    /** A machine of a client */
    clientMachineId?: number;
    /** Laptop T14 (S/N 5CG123) */
    machine: string;
    /** The machines that one is in, the nearest first */
    in: string[];
    /** Of the last of them all */
    state: 'free' | 'out' | 'check' | 'maintenance' | 'lost';
    holder?: string;
    client?: { id: number; name: string };
    location?: string;
    locationIn?: string[];
    /** The client keeps the part when the machine comes back. */
    stays: boolean;
    comesBack?: true;
}

/** The check place a checkout is at; both are null when that is gone. */
interface CheckMark {
    id: number | null;
    name: string | null;
    locationIn?: string[];
}

/** Pieces that are out: with a person, in check, or in a machine. */
interface CheckoutRecord {
    id: number;
    inventoryItemId: number;
    itemName: string;
    checkedOutBy: string;
    quantity: number;
    checkedOutAt: string;
    checkedInAt: string | null;
    isLost: boolean;
    notes: string | null;
    clientId: number | null;
    jobNumber: string | null;
    writtenOffAt: string | null;
    writtenOffBy: string | null;
    /** The numbered piece it is about; removed: its number was taken away since */
    unit?: UnitName & { removed?: true };
    check?: CheckMark;
    installed?: InstalledIn;
}

/** A checkout that was just checked in. */
interface CheckedInRecord extends CheckoutRecord {
    /** It was the last part of this kit that was out. */
    kitCheckoutId?: number;
    /** The notes from before, when the return replaced them */
    notesBefore?: string | null;
}

/** What is in a machine, with what is in that. */
interface MachinePart {
    itemId: number;
    name: string;
    serialNumber?: string;
    unitId?: number;
    quantity: number;
    lost?: true;
    comesBack?: true;
    inside?: MachinePart[];
}

/** Where a numbered piece is. */
type UnitState = 'free' | 'out' | 'check' | 'installed' | 'lost' | 'removed';

/** What a piece can be booked back from that does not name it: checkouts without a number. */
interface UnitCanBe {
    /** It can be one of those that are on the shelf. */
    there: boolean;
    records: number[];
    lost: boolean;
}

/** One piece with everything about it: only when the status was asked for with it. */
interface ItemUnit extends UnitName {
    state: UnitState;
    location: string | null;
    /** Its own shelf, not that of the item */
    ownLocation: boolean;
    maybeOut: boolean;
    record: CheckoutRecord | null;
    history: CheckoutRecord[];
    canBe?: UnitCanBe;
    locationIn?: string[];
    /** What is in it, when it is a machine */
    inside?: MachinePart[];
    /** What goes into it is asked whether it comes back. */
    asks?: true;
}

/** How many pieces have a serial number. */
interface ItemSerials {
    active: number;
    /** On the shelf without a number */
    withoutNumber: number;
    /** Out without a number */
    outWithout: number;
}

/** A piece in the list of all numbered pieces of an item. */
interface UnitRow extends UnitName {
    state: UnitState;
    location: string | null;
    own?: boolean;
    record: CheckoutRecord | null;
    locationIn?: string[];
    canBe?: UnitCanBe;
    /** How many parts are in it */
    parts?: number;
    asks?: true;
}

/** GET /api/inventory/units/{id}; null for an item without numbers. */
interface UnitList {
    quantity: number;
    withoutNumber: number;
    outWithout: number;
    pieces: UnitRow[];
}

/** A checkout without a number that a new number may belong to. */
interface UnitChoice {
    recordId: number;
    holder: string;
    quantity: number;
    check?: true;
    comesBack?: true;
}

/** POST /api/inventory/units/add */
interface UnitAdded extends UnitName {
    quantity: number;
    active: number;
    /** The number was there before and has its history back. */
    restored?: true;
    outWithout?: UnitChoice[];
}

/** 409 of the requests about pieces: a question instead of an answer when ask is there. */
interface UnitQuestion {
    error: string;
    ask?: 'product' | 'quantity' | 'back' | 'where' | 'which';
    quantity?: number;
    choices?: UnitChoice[];
    /** To 'which', of a write-off: the pieces it can be; must: only one of them is an answer */
    pieces?: UnitName[];
    must?: boolean;
}

/** An item in a kit. */
interface KitLine {
    componentItemId: number;
    name: string;
    sku: string | null;
    /** By name in the view and the edit window, by number in the status */
    itemType: ItemTypeNumber | ItemTypeName;
    perKitQuantity: number;
    availableQuantity: number;
}

interface KitCheckout {
    id: number;
    kitItemId: number;
    checkedOutBy: string;
    quantity: number;
    checkedOutAt: string;
    checkedInAt: string | null;
    isLost: boolean;
    notes: string | null;
    clientId: number | null;
    jobNumber: string | null;
}

interface KitShortage {
    name: string;
    required: number;
    available: number;
}

/** POST /api/inventory/kit/checkout */
interface KitCheckoutAnswer {
    completed: boolean;
    /** Nothing was booked: parts are missing. */
    needsConfirmation: boolean;
    /** It may go out with what is there. */
    allowPartial: boolean;
    shortages: KitShortage[];
}

/** A consumable of a kit that went out: how much of it was used is asked when the kit comes back. */
interface KitCountLine {
    consumableItemId: number;
    name: string;
    allocatedQuantity: number;
}
/** used: what was used is counted; remain: what came back. */
type KitCountMode = 'used' | 'remain';

/** GET /api/inventory/kit/reconcile/meta/{id} */
interface KitCount {
    enabled: boolean;
    mode: KitCountMode;
    lines: KitCountLine[];
}

/** What was used of a consumable. */
interface KitUsage {
    consumableItemId: number;
    usedQuantity: number;
}

/** What POST /api/inventory/kit/link, /quantity and /unlink get beside the kit itself */
interface KitChange {
    componentItemId: number;
    quantity?: number;
}

/** GET /api/inventory/kit/{id}/components */
interface KitComponents {
    components: KitLine[];
    buildable: number;
}

/** The numbers the stock bar shows. */
interface StockNumbers {
    quantity: number;
    availableQuantity: number;
    checkedOutCount: number;
    outForMaintenanceCount: number;
    lostCount: number;
    minimumQuantity: number;
    /** Only when there are any */
    inCheck?: number;
    installed?: number;
}

/** What both answers about one item say: ItemStatus and ItemDetails. */
interface ItemFigures extends StockNumbers {
    id: number;
    name: string;
    sku: string | null;
    location: string | null;
    locationIn?: string[];
    itemType: ItemTypeNumber | ItemTypeName;
    isLowStock: boolean;
    scanWarning: string | null;
    description: string | null;
    activeCheckouts: CheckoutRecord[];
    lostCheckouts: CheckoutRecord[];
    expiryDate: string | null;
    categoryName: string | null;
    categoryColor: string | null;
    tags: ItemTag[];
    metadataImageUrl: string | null;
    metadataBrand: string | null;
    metadataCategory: string | null;
    metadataDescription: string | null;
    allowPartial: boolean;
    /** How many complete kits there are parts for */
    buildableQuantity: number;
    components: KitLine[] | null;
    activeKitCheckouts: KitCheckout[] | null;
    nextMaintenanceDue: string | null;
    maintenanceOut: boolean;
    serials?: ItemSerials;
    /** Only when it was asked for with this piece */
    unit?: ItemUnit;
}

/** GET /api/inventory/status and POST /api/inventory/quick-add: for a scan. */
interface ItemStatus extends ItemFigures {
    itemType: ItemTypeNumber;
}

/** GET /api/inventory/item/{id}: for the view of an item. */
interface ItemDetails extends ItemFigures {
    itemType: ItemTypeName;
}

/** An item in what a search or a scan finds. */
interface ItemRow {
    id: number;
    name: string;
    location: string | null;
    sku: string | null;
    itemType: ItemTypeNumber;
    availableQuantity: number;
    categoryName: string | null;
    categoryColor: string | null;
    tags: string[];
    locationIn?: string[];
    /** It has only words similar to those of the search. */
    similar?: true;
    /** The piece whose number was looked for */
    unit?: UnitName;
}

/** GET /api/inventory/available: the list on the overview. */
interface AvailableItem {
    id: number;
    name: string;
    location: string | null;
    locationIn?: string[];
    sku: string | null;
    availableQuantity: number;
    categoryName: string | null;
    categoryColor: string | null;
    isLowStock: boolean;
}

interface CategoryChoice {
    id: number;
    name: string;
    color: string | null;
    locationRequired: boolean;
    numberTemplateId: number | null;
}

/** An item as the edit window gets it. */
interface EditedItem {
    id: number;
    name: string;
    quantity: number;
    availableQuantity: number;
    description: string | null;
    location: string | null;
    locationIn?: string[];
    sku: string | null;
    minimumQuantity: number;
    itemType: ItemTypeName;
    checkedOutCount: number;
    lostCount: number;
    isLowStock: boolean;
    scanWarning: string | null;
    createdAt: string;
    updatedAt: string;
    categoryId: number | null;
    categoryName: string | null;
    categoryColor: string | null;
    expiryDate: string | null;
    isPublic: boolean;
    tags: ItemTag[];
    metadataImageUrl: string | null;
    metadataBrand: string | null;
    metadataCategory: string | null;
    metadataDescription: string | null;
    allowPartial: boolean;
    buildableQuantity: number;
    components: KitLine[] | null;
    locationRequired: boolean;
    inCheck?: number;
    installed?: number;
    serials?: ItemSerials;
}

/** GET /api/inventory/form-data; item only when it was asked for one. */
interface ItemFormData {
    item?: EditedItem;
    categories: CategoryChoice[];
    locations: string[];
    tags: string[];
}

/** An entry of what was changed on an item. */
interface ItemAuditEntry {
    id: number;
    at: string;
    user: string | null;
    origin: string;
    action: string;
    changes: string[];
}

/** GET /api/inventory/item/{id}/audit */
interface ItemAudit {
    entries: ItemAuditEntry[];
    /** The entry the next page starts before; null: there is none */
    more: number | null;
    newest: boolean;
}

/** GET /api/jobs/item/{id} */
interface ItemJob {
    jobNumber: string;
    at: string;
    who: string;
    action: string;
    quantity: number;
    serialNumber?: string;
}

/** GET /api/cost/item/{id}; without a body for an item without costs */
interface ItemCost {
    inventoryItemId: number;
    unitCost: number;
    purchaseDate: string | null;
    usefulLifeMonths: number | null;
}

/** GET /api/inventory/maintenance/status/{id} */
interface ItemMaintenance {
    inventoryItemId: number;
    schedule: {
        inventoryItemId: number;
        lastMaintainedDate: string | null;
        intervalValue: number;
        /** 0 days, 1 months, 2 years */
        intervalUnit: number;
        notes: string | null;
        nextDueDate: string | null;
        isOverdue: boolean;
    } | null;
    openVisit: {
        id: number;
        inventoryItemId: number;
        quantity: number;
        vendorId: number | null;
        vendorName: string | null;
        outForMaintenanceAt: string;
        returnedAt: string | null;
        notes: string | null;
        isOut: boolean;
    } | null;
}

/** A safety data sheet from PubChem. */
interface SafetySheet {
    id: number;
    inventoryItemId: number;
    /** Only in the list of all sheets */
    itemName?: string;
    source: string;
    chemicalName: string;
    cid: string | null;
    casNumber: string | null;
    signalWord: string | null;
    pictograms: string | null;
    hazardStatements: string | null;
    precautionaryStatements: string | null;
    sdsUrl: string | null;
    fetchedAt: string;
}

/** POST /api/sds/lookup */
interface SafetyLookup {
    success: boolean;
    sheets?: SafetySheet[];
    error?: string;
    /** Names of chemicals that are near */
    suggestions?: string[];
}

/** POST /api/barcode-lookup gives a list of these, or { success: false, error } when no source could be reached. */
interface ProductFound {
    id: number;
    source: string;
    name: string;
    description: string | null;
    imageUrl: string | null;
    brand: string | null;
    category: string | null;
    size: string | null;
    weight: string | null;
}

/** GET /api/number-templates: a template with the number it gives next. */
interface NumberTemplate {
    id: number;
    next: string;
}
