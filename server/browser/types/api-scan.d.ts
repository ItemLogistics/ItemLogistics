// What the server says about a scanned code, and what it takes and gives for "Scan several" (server/src/modules/stock).

/** An item at a location. */
interface LocationItem extends ItemRow {
    /** The numbered pieces with their own shelf there */
    pieces?: (UnitName & { installed?: InstalledIn })[];
    /** How many are in check there */
    inCheck?: number;
}

/** A location inside another one. */
interface LocationBox {
    id: number;
    name: string;
    code: string;
    items: number;
    check?: true;
}

/** A location by the code on its label. */
interface LocationFound {
    id: number;
    name: string;
    code: string;
    contents: LocationItem[];
    /** Whether the visitor may book here */
    canMove: boolean;
    /** What is put here waits for a check. */
    check?: true;
    /** The locations around it, the nearest first */
    inside?: { id: number; name: string }[];
    boxes?: LocationBox[];
    itemsWithin?: number;
    /** The open prepared orders that stand here, by the day they are looked at again. reviewOn: yyyy-MM-dd */
    orders?: { id: number; name: string; pieces: number; reviewOn: string }[];
}

/** GET /api/scan: everything a code stands for. */
interface ScanAnswer {
    location: LocationFound | null;
    client: { id: number; displayName: string; number: string | null } | null;
    /** It is the label of a location that was deleted. */
    locationGone: boolean;
    items: ItemRow[];
    machines?: ClientMachine[];
}

/** GET /api/scan/views: what the scan views can offer. */
interface ScanViewsOffered {
    /** The check places by name, each with how many pieces are in check there */
    places: { id: number; name: string; inCheck: number }[];
    /** Whether anything is in check, and in a machine */
    inCheck: boolean;
    installed: boolean;
    /** The setting what happens to returned items */
    returns: 'ask' | 'stock' | 'check';
}

/** 200 of POST /api/scan/move */
interface ScanMoved {
    rows: number;
    /** Kits whose parts are all back */
    kitsBack: { kitId: number; name: string }[];
}

/** 400 and 409 of POST /api/scan/move: nothing was booked. */
interface ScanRefused {
    /** The row that is wrong, from 0; null: none of them alone */
    row: number | null;
    error: string;
    /** The booking was taken back before, and can not be made any more. */
    discarded?: true;
    /** It is not said whether a part comes back. */
    asks?: true;
}

/** GET /api/scan/move/{requestId}: what became of a booking without an answer. */
interface ScanBooking {
    booked: boolean;
    result: ScanMoved | null;
}

/** GET /api/search/items: the ids the full-text search finds; ids is null while its index is not ready. */
interface SearchedItems {
    ids: number[] | null;
    similar: boolean;
}

interface PastCheckout {
    id: number;
    itemId: number;
    itemName: string;
    sku: string | null;
    quantity: number;
    checkedOutBy: string;
    /** How it ended, in the language of the page */
    standing: string;
    endedAt: string;
    jobNumber: string | null;
    notes: string | null;
}

interface PastEntry {
    id: number;
    username: string;
    action: string;
    details: string | null;
    timestamp: string;
    /** The day of the report that has it */
    day: string;
}

/** GET /api/search/past; a group that the visitor may not see or that is not ready is null. */
interface SearchedPast {
    /** False: this site shows this visitor neither group. */
    on: boolean;
    checkouts: PastCheckout[] | null;
    log: PastEntry[] | null;
}
