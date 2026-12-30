// What the server says about the pieces of an item with a serial number (server/src/stock/unit-status.ts, unit-edit.ts,
// asset-number.ts and unit-condition.ts). The other types of an item are in api-item.d.ts.

/** What an admin or a manager calls the state of a piece (#455), such as "Broken". */
interface PieceCondition {
    id: number;
    name: string;
    /** The one chosen for it, #rrggbb; null: that of its name. Not in an answer of the release before */
    color?: string | null;
}

/** One a piece can get. */
interface ConditionChoice extends PieceCondition {
    /** Its standard location, only when it has one; check: a check place */
    place?: { id: number; name: string; check?: true };
}

/** A piece with a serial number, as far as a list or a checkout names it. */
interface UnitName {
    id: number;
    serialNumber: string;
    /** Its additional number (#457): in a scan, its card and the list, only while the module is on */
    assetNumber?: string | null;
    /** In a scan, its card, the lists of an item and of a location: only while there is a condition at all */
    condition?: PieceCondition | null;
    /** In a scan (#460): only while the module of the seals is on, and on a piece that was sealed once */
    seal?: SealMark;
}

/** A software or a licence on a piece (#459). */
interface UnitSoftware {
    id: number;
    /** Its name and version, with what tells it from another entry of that name */
    label: string;
    licence: boolean;
    /** yyyy-MM-dd */
    endsOn: string | null;
    state: 'current' | 'soon' | 'expired';
}
/** Only while that module is on */
interface UnitSoftwareHaving {
    /** Only when there is one */
    software?: UnitSoftware[];
    /** Its category lets it have one. */
    maySoftware?: true;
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
interface ItemUnit extends UnitName, UnitSoftwareHaving {
    seal?: UnitSeal;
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
    /** What it can get, only while there is a condition; not for a removed one */
    conditions?: ConditionChoice[];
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
interface UnitRow extends UnitName, UnitSoftwareHaving {
    seal?: UnitSeal;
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
    /** What they can get, only while there is a condition */
    conditions?: ConditionChoice[];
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

/** POST /api/inventory/units/asset */
interface UnitAssetSet {
    id: number;
    assetNumber: string | null;
}

/** POST /api/inventory/units/condition */
interface UnitConditionSet {
    id: number;
    condition: PieceCondition | null;
}

/** 409 of the requests about pieces: a question instead of an answer when ask is there. */
interface UnitQuestion {
    error: string;
    ask?: 'product' | 'quantity' | 'back' | 'where' | 'which' | 'seal' | 'openSeal';
    quantity?: number;
    choices?: UnitChoice[];
    /** To 'which', of a write-off: the pieces it can be; must: only one of them is an answer */
    pieces?: UnitName[];
    must?: boolean;
}
