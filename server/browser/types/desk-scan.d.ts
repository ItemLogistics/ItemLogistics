/** Whether something of the desk field is still to come: the page must not be loaded anew now. */
declare function deskBusy(): boolean;
/** While scans are looked up a promise of whether what they lead to is there, else null */
declare function deskScan(): Promise<boolean> | null;
/** Opens a hit. code: what was scanned for it. A promise if the next scan has to wait for it */
declare function deskOpen(hit: DeskHit, code?: string): Promise<void> | void;
/** What "Add Item" does for a text that finds nothing; null: not for this visitor or this text. */
declare function deskAdd(text: string, scanned?: boolean): (() => void) | null;
/** A scan that was typed into a choice in the view of an item. */
declare function deskTake(code: string): void;
/** "Scan several" of the desk field */
declare function scanSeveralNow(): void;
/** Opens the scan window from the view of an item, then runs this. */
declare function scanWindowThen(run: () => void): void;

/** Keys that came as fast as a scanner sends them into the field; list: what was searched for in the list before */
interface DeskBurst {
    code: string;
    at: number;
    list: string | null;
}
/** The keys typed into the view of an item. place: the field they went into, before and client: what it and its hidden field had */
interface DeskOwnKeys {
    code: string;
    at: number;
    place?: HTMLInputElement | null;
    before?: string;
    client?: string;
    /** What was chosen of what is agreed with that client (#461) */
    service?: number | null;
}
/** A code was scanned in the view of an item; borrower: the field it was typed into, if it is one */
interface DeskFrom {
    borrower?: HTMLInputElement | null;
}
/** What is known of a code or a text: its hits, a row of the list, or what the search finds. */
interface DeskAnswer {
    code: string;
    hits: DeskHit[];
    /** It is the label of a location that was deleted. */
    gone: boolean;
    row?: Awaited<ReturnType<InventoryList['hit']>>;
    search?: DeskFound;
}
/** What opens once no window is closing any more, and the text that led there */
interface DeskNext {
    open: () => void;
    text: string;
    isItem?: boolean;
}
/** The piece with a serial number that was scanned, and its item */
interface DeskPiece {
    of: number;
    unit: UnitName;
}
