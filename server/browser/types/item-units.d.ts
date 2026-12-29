/** The pieces with a serial number in the view of an item (#10). */
declare var itemUnits: {
    /** Chooses the piece the item was scanned as. */
    scanned(item: ItemDetails): void;
    /** The piece with this id (of the piece, not of the item) was handed out: that it is out then is no news to say. */
    booked(unitId: number): void;
};

/** The piece chosen in the form, or the one the item was scanned as */
interface ItemUnitsPiece {
    id: number;
    serialNumber?: string;
    canBe?: UnitCanBe;
}

/** The item in the edit window with its numbers. */
interface ItemUnitsEdit {
    /** Its data, as inventory-edit.js keeps it up to date */
    item: EditedItem;
    pieces: UnitRow[];
    /** What a piece can get, only while there is a condition (#455) */
    conditions?: ConditionChoice[] | undefined;
    /** The pieces added here, the newest first */
    added: number[];
    /** By piece: the checkouts without a number that may be about it, and a message */
    offers: Map<number, UnitChoice[]>;
    said: Map<number, { text: string; isBad?: boolean }>;
    /** By number: why it was refused */
    refused: Map<string, string>;
    /** The piece being changed or removed */
    open: ItemUnitsRename | { id: number; is: 'remove'; text?: string } | null;
    isAll: boolean;
    /** What waits; the first one is on its way or has the question asked */
    jobs: (ItemUnitsReading | ItemUnitsSending)[];
    asked: ItemUnitsAsked | null;
    isBusy: boolean;
    /** Called once nothing is on its way */
    waiting: (() => void)[];
    /** One Yes to a higher quantity counts for the numbers after it. */
    isRaising: boolean;
    /** The field was used for this item. */
    isUsed: boolean;
    isClosing: boolean;
    /** The reasons of all that were refused */
    failed: string[];
    /** Why the list could not be read */
    problem?: string | null;
}
interface ItemUnitsRename {
    id: number;
    /** asset: its additional number (#457) */
    is: 'rename' | 'asset';
    /** As it is typed */
    text: string;
}
/** The list is read. */
interface ItemUnitsReading {
    read: true;
    id?: undefined;
    path?: undefined;
    body?: undefined;
    /** Never asked anything */
    answers?: object;
}
/** A request about a piece. */
interface ItemUnitsSending {
    read?: undefined;
    path: 'add' | 'rename' | 'asset' | 'condition' | 'remove' | 'link';
    /** Not there for a new one */
    id?: number;
    /** How it is called in a message; about: in a question */
    name: string;
    about?: string;
    body: ItemUnitsBody;
    /** To the questions so far */
    answers: Pick<ItemUnitsBody, 'raise' | 'sameOnEvery'>;
    /** What the answer is, each request knows of its own. */
    done(answer: unknown, body: ItemUnitsBody): Promise<void> | void;
}
interface ItemUnitsBody {
    itemId?: number;
    id?: number;
    serialNumber?: string;
    /** The additional number; empty clears it. */
    number?: string;
    /** null for none */
    conditionId?: number | null;
    recordId?: number;
    /** The piece leaves the quantity, too. */
    gone?: boolean;
    raise?: boolean;
    sameOnEvery?: boolean;
}
interface ItemUnitsAsked {
    error: string;
    ask: 'product' | 'quantity' | 'back';
    job: ItemUnitsSending;
}
/** What a button in the list does; record: the checkout it names */
type ItemUnitsAct = (w: ItemUnitsEdit, u: UnitRow, record: number) => void;
