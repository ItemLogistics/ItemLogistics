// What the server says about items: their status, checkouts, machines and kits (server/src/stock, server/src/modules/stock); their
// pieces with a serial number are in api-unit.d.ts. A time is ISO text in UTC, a date without a time is yyyy-MM-dd.

/** 0 consumable, 1 reusable, 2 kit: in the status, in lists and in what a scan finds. */
type ItemTypeNumber = 0 | 1 | 2;
/** The same by name: in the view of an item and in its edit window. */
type ItemTypeName = 'Consumable' | 'Reusable' | 'Kit';

interface ItemTag {
    id: number;
    name: string;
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
    /** The prepared order the last of them is set aside in; its state is check then */
    order?: OrderRef;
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

/** A prepared order something is set aside in; name: who it is for. */
interface OrderRef {
    id: number;
    name: string;
    location: string | null;
}
/** What of a consumable is set aside in one order */
interface SetAside {
    order: OrderRef;
    quantity: number;
}

/** The check place a checkout is at; both are null when that is gone, and for what is set aside in a prepared order. */
interface CheckMark {
    id: number | null;
    name: string | null;
    /** Only while it is set aside in one */
    order?: OrderRef;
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
    /** It was written off without being lost: from check, or from the shelf, where checkedOutBy is empty (#455) */
    direct?: true;
    /** The numbered piece it is about; removed: its number was taken away since */
    unit?: UnitName & { removed?: true };
    check?: CheckMark;
    installed?: InstalledIn;
    /** What it belongs to of what is agreed with its client (#461); mayAssign: it is out, and its client has any such entry */
    service?: ServiceNamed;
    mayAssign?: true;
    /** Its return leads to a check place, as its seal was opened while it was away (#460) */
    mustCheck?: true;
}

/** A checkout that was just checked in. */
interface CheckedInRecord extends CheckoutRecord {
    /** It was the last part of this kit that was out. */
    kitCheckoutId?: number;
    /** The notes from before, when the return replaced them */
    notesBefore?: string | null;
    /** The check place its piece went to, as its seal was not intact (#460) */
    inCheck?: { id: number; name: string };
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
    service?: ServiceNamed;
    mayAssign?: true;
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
    /** Only when there are any. prepared: set aside in prepared orders, which inCheck does not count */
    inCheck?: number;
    prepared?: number;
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
    /** Only of a consumable, and only while something of it is set aside */
    setAside?: SetAside[];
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
    /** It was found by the number of its seal (#460); valid: that one is on it now */
    bySeal?: { number: string; valid: boolean };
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
    prepared?: number;
    setAside?: SetAside[];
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
