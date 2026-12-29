// The scan views (#462) for the scripts of several pages: what a scan means in each (scan-views.js), what is not in the list
// (scan-lines.js), the question about another client (scan-out.js) and the change between them (scan-switch.js). "Everything" is no view
// of the list: it is the list as it always was, null.

/** What a list is for, as the server knows it (server/src/stock/scan-view.ts). */
type ScanView = 'out' | 'in' | 'install' | 'takeout';

/** What a scan is in a view: in the list, not in it, only a note, chosen (who gets it), or one of several to choose from. */
interface ScanJudged {
    is: 'row' | 'line' | 'note' | 'chosen' | 'choice';
    /** Why it is not in the list */
    says?: string;
    /** The view that helps, and the prepared order it is set aside in */
    opens?: ScanView | 'review' | 'order' | 'everything';
    order?: OrderRef;
}

/** What a scan means in a view: the rule in tests/fixtures/scan-views.json. */
interface ScanViews {
    judge(view: ScanView, found: Found | FoundNothing | null): ScanJudged;
    /** Why a row does not fit the view (any more); null: it does. */
    unfit(view: ScanView, row: ScanRow): ScanJudged | null;
}

/** A scan that is not in the list. */
interface ScanLine {
    /** The same for the same thing */
    key: string;
    name: string;
    says: string;
    /** What was scanned, for "Open …" */
    code: string;
    opens?: ScanJudged['opens'];
    order?: OrderRef;
    /** What "Details" shows; not there for an unknown code */
    item?: ItemStatus;
    machine?: ClientMachine;
    /** The scans that stand on it: the counts of the camera, null for any other scan */
    scans: (ScanSeen | null)[];
}
interface ScanLines {
    /** False if the same scan said the same already. */
    add(line: Omit<ScanLine, 'scans'>, scan: ScanSeen | null): boolean;
    /** Goes, as it is in the list now. */
    taken(key: string): void;
    /** Takes back this scan of the camera; false: it stands on no line. */
    uncount(scan: ScanSeen): boolean;
    /** Reads the lines of an item again. */
    renew(id: number): void;
    /** One text for labels that are not used here; null: none */
    note(text: string | null): void;
    size(): number;
    draw(): void;
}
interface ScanLinesHandlers {
    /** What the item of a line is in the view of the list now */
    judge(item: ItemStatus): ScanJudged;
    details(line: ScanLine): void;
    /** Whether there is this view, what it is called, and why it cannot be opened now ('' when it can) */
    has(view: string): boolean;
    called(view: string): string;
    barred(): string;
    open(view: string, code: string): void;
}

/** The question about a client scanned while the rows are for somebody else. */
interface ScanOut {
    isOpen(): boolean;
    ask(client: FoundClient): void;
    /** The list was drawn: the question goes when it is no longer one. */
    draw(): void;
    /** Booked: the client that was waiting for it, or null. */
    next(): FoundClient | null;
    /** Nothing was booked: that client has to be scanned again. */
    failed(): void;
}

/** What a page gives the views beside ScanPage. */
interface ScanPageViews {
    /** Gets data-scan-view and data-scan-card, for the style sheet. */
    root: HTMLElement;
    /** The name of the view as the title; null: that of the page */
    title?(name: string | null): void;
    /** Shows one thing on its card, over the list. */
    card(found: FoundItem | FoundMachine): void;
    /** Looks a code up as if it was scanned one at a time. */
    bring(code: string): void;
    camera(isOn: boolean): void;
}

/** How the page is opened: by a tap on "Scan", by its address, by "Scan several"; null: to add something or for what comes next in it. */
type ScanOpening = 'tap' | 'link' | 'several' | null;

interface ScanSwitch {
    /** The page is opened, after a booking that was kept is on it again. */
    open(how: ScanOpening): void;
    /** The page is closed. */
    closed(): void;
    /** One thing is looked up, one at a time: that is today's window, for this time. */
    leave(): void;
    /** Why the list of Everything cannot be used now, '' when it can */
    barred(): string;
    /** To Everything for this time. False: it cannot, and that was said. */
    everything(): boolean;
    /** Shows an item on the card over the view; false: none is open. */
    look(id: number, unit?: { id: number } | null): boolean;

    // For "Scan several"
    /** The list is on the page now, in the view it was begun in. */
    listed(): void;
    /** Why no scan is taken now, '' when one is */
    holds(): string;
    /** Whether the list is not to be booked now */
    isHeld(): boolean;
    /** Something was scanned: the card over the view goes. */
    scanned(): void;
    /** What becomes of a scan. done: it is dealt with; client: whom the list is for; go: as ever. late: the client was changed by hand meanwhile */
    take(found: Found | FoundNothing | null, query: string | null | undefined, from: ScanFrom, label: ScanSeen | null | undefined, late: boolean): 'done' | 'client' | 'go';
    /** It is in the list now. True if the other label of its box stood on a line, which is taken back */
    taken(found: FoundItem, query: string | null | undefined, label: ScanSeen | null | undefined): boolean;
    /** The list is full. */
    refused(found: FoundItem, query: string | null | undefined): void;
    /** A code that could not be looked up, or that nobody has. False: not in a view */
    unknown(code: string | null | undefined, message: string, isCamera: boolean): boolean;
    /** Whether a row does not fit any more: it is a line now. */
    unfit(row: ScanRow): boolean;
    details(item: ItemStatus): void;
    drawn(): void;
    /** Booked: what is said, with how many scans are not in the list */
    done(message: string): string;
    /** After that: whoever waited for it is next. */
    booked(): void;
    failed(): void;
    /** How many scans are not in the list */
    size(): number;
}
/** What "Scan several" gives them. */
interface ScanSwitchList {
    list: ScanList;
    look: ScanLook;
    page: ScanPage;
    account: string;
    on(): boolean;
    toggle(): void;
    /** The client that is kept: whom the list is for */
    client(picked: ClientChosen | null): void;
    /** How many lists were booked */
    booked(): number;
    sound(kind: ScanSound): void;
    /** The button that books the list */
    send: HTMLButtonElement;
}
