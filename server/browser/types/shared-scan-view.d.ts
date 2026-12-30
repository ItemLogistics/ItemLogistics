// The scan views (#462) for the scripts of several pages: what a scan means in each (scan-views.js), what is not in the list
// (scan-lines.js), the question about another client (scan-out.js), the chooser of Check In (scan-in.js), the box of Review (scan-review.js),
// the device of Parts (scan-parts.js) and the change between them (scan-switch.js). "Everything" is no view of the list: it is the list as it always was, null.

/** What a list is for, as the server knows it (server/src/stock/scan-view.ts). */
type ScanView = 'out' | 'in' | 'install' | 'takeout';
/** What a page shows once something is chosen. Review has no list. */
type ScanMode = ScanView | 'review' | 'everything';

/** What a scan is in a view: in the list, not in it, only a note, chosen (who gets it, or the check place), or one of several to choose from.
    In Parts also the device, or one whose parts are shown. */
interface ScanJudged {
    is: 'row' | 'line' | 'note' | 'chosen' | 'choice' | 'device' | 'parts';
    /** Why it is not in the list */
    says?: string;
    /** The view that helps, and the prepared order it is set aside in */
    opens?: ScanView | 'review' | 'order' | 'everything';
    order?: OrderRef;
    /** Check In: it lies on the shelf, and could go from there into check. */
    isOnShelf?: boolean;
}

/** What a scan means in a view: the rule in tests/fixtures/scan-views.json. */
interface ScanViews {
    /** machine: the device that is set in Parts */
    judge(view: ScanView, found: Found | FoundNothing | null, machine?: ScanMachine | null): ScanJudged;
    /** The same in Parts when it is only about the software on devices */
    judgeSoftware(found: Found | FoundNothing | null): ScanJudged;
    /** Why a row does not fit the view (any more); null: it does. */
    unfit(view: ScanView, row: ScanRow, machine?: ScanMachine | null): ScanJudged | null;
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
    isOnShelf?: boolean;
    /** From the shelf into check: on its way, and what was sent, until the server has booked or refused it */
    isSending?: boolean;
    sent?: { body: ScanRequest; target: ScanTarget };
    /** The scans that stand on it: the counts of the camera, null for any other scan */
    scans: (ScanSeen | null)[];
}
interface ScanLines {
    /** False if the same scan said the same already. */
    add(line: Omit<ScanLine, 'scans'>, scan: ScanSeen | null): boolean;
    /** Goes, as it is in the list now. */
    taken(key: string): void;
    /** Takes back this scan of the camera, or one of a hand scanner (null) from the line with this key; false: it stands on no line. */
    uncount(scan: ScanSeen | null, key?: string): boolean;
    /** Reads the lines of an item again. */
    renew(id: number): void;
    /** Says again what is wrong with each line when another view is open. */
    judge(view: ScanView): void;
    /** Whether one of them could go from the shelf into check. */
    isOnShelf(): boolean;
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
    /** Where what is on the shelf can go into check; null: nowhere, an empty name: not chosen yet */
    intoCheck(line: ScanLine): { name: string } | null;
    /** Puts one piece there; true: it is booked. */
    put(line: ScanLine): Promise<boolean>;
    /** The lines are on the page as they are now. */
    drawn(): void;
}

/** The chooser of the views Check In and Take Out. */
interface ScanIn {
    /** Asks the server for the check places. isAnew: also while an answer is on its way */
    read(isAnew?: boolean): void;
    draw(): void;
    /** Where an empty list goes: to the check place used last, and as the setting says */
    start(): ScanTarget | null;
    /** The server has said which places there are. */
    isKnown(): boolean;
    /** The label of a check place was scanned. False: it was chosen already */
    scanned(place: { id: number; name: string }): boolean;
    /** Something was booked: how many are in check at each place is asked again. */
    booked(): void;
    intoCheck: ScanLinesHandlers['intoCheck'];
    put: ScanLinesHandlers['put'];
}
interface ScanInHandlers {
    /** The id of the check place used last on this device, and one that is used now */
    last(): unknown;
    use(place: number): void;
    /** Whether a line in "Not in the list" waits for a place */
    hasShelfLine(): boolean;
    /** What the server offers; null: it could not be read. */
    said(offered: ScanViewsOffered | null): void;
}

/** The box of the view Review. */
interface ScanReview {
    open(): void;
    close(): void;
    /** What is in check can have changed. */
    again(): void;
    /** A code was scanned or typed. find: looks it up */
    take(find: () => Promise<Found | null>, query: string): void;
    /** Something is typed or chosen and not saved, or a decision has no answer. */
    isDirty(): boolean;
}
interface ScanReviewHandlers extends Pick<ScanLinesHandlers, 'has' | 'called' | 'open'> {
    /** A card lies over the view. */
    isCard(): boolean;
    /** Shows an item, or one piece of it, on that card. */
    details(id: number, unit?: { id: number } | null): void;
}
/** What is chosen and typed for the open entry. undefined: as it is */
interface ScanReviewForm {
    /** "Not OK" was pressed. */
    isBad: boolean;
    /** null: there is only one piece. all: as many as there were */
    quantity: HTMLInputElement | null;
    all: number;
    note: HTMLInputElement;
    conditionId: number | null | undefined;
    placeId: number | undefined;
    /** Somebody chose the place, not only its condition did. */
    isPlaceChosen: boolean;
}

/** The view Parts: its two sides, and the device. */
interface ScanParts {
    /** The switch between the sides, and the device with its software or its parts */
    boxes: [HTMLElement, HTMLElement];
    offered(answer: Pick<ScanViewsOffered, 'installed'>): void;
    /** The side it begins with */
    first(): 'install' | 'takeout';
    /** Only Software is on: a device and no list */
    isSoftwareOnly(): boolean;
    judge: ScanViews['judge'];
    /** Whether a hand scanner read both labels of a box one right after the other, and the piece is no row. before: the label with the SKU was read first and counted for itself; after: this is that label */
    boxOf(found: Found | FoundNothing | null, is: ScanJudged, from: ScanFrom): 'before' | 'after' | null;
    /** Where an empty list of Install goes: into the device that stayed */
    start(): ScanTarget | null;
    /** Something was scanned: an offer that is too old goes. */
    scanned(): void;
    /** The device was scanned, or one whose parts are shown. null: rows wait for another one */
    take(found: Found): 'new' | 'same' | null;
    set(machine: ScanMachine): boolean;
    /** Something was booked: the device is read again. */
    booked(): void;
    /** It is read again if it is a piece of this item. */
    renew(id: number): void;
    draw(): void;
}
interface ScanPartsHandlers {
    /** Gets data-scan-alone while there is no list, for the style sheet. */
    root: HTMLElement;
    /** Changes to the other side, if it can be. */
    open(side: 'install' | 'takeout'): void;
    /** A scanner typed a code into a field of the software. */
    scan(code: string): void;
    /** The cursor goes to the search field. */
    focus(): void;
    /** A part was put into the list. */
    taken(item: ItemStatus): void;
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
    /** ignored: a code before the camera that was read already */
    camera(isOn: boolean, ignored?: string): void;
    /** The code the camera read, if nothing was scanned since; null: none */
    cameraCode(): string | null;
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
    /** The same for a code or a name that is looked up now. True: Review is open and takes it, and the page shows nothing itself. */
    reads(find: () => Promise<Found | null>, query: string): boolean;
    isReview(): boolean;
    /** Why the list of Everything cannot be used now, '' when it can */
    barred(): string;
    /** To Everything for this time. False: it cannot, and that was said. */
    everything(): boolean;
    /** Parts, with this device: "Install parts" on a card. While rows of another view wait it says so. */
    install(machine: ScanMachine): void;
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
    /** Where an empty list of a view goes, but for Check Out */
    start(): ScanTarget | null;
    /** The server refused the list as a whole. */
    outdated(): void;
    drawn(): void;
    /** Booked: what is said, with how many scans are not in the list */
    done(message: string): string;
    /** After that: whoever waited for it is next. */
    booked(): void;
    failed(): void;
    /** How many scans are not in the list, and whether something in Review is not saved: the page is not loaded again then */
    size(): number;
}
/** What "Scan several" gives them. */
interface ScanSwitchList {
    list: ScanList;
    look: ScanLook;
    page: ScanPage;
    /** The account the page is for, and its name */
    account: string;
    name: string;
    on(): boolean;
    toggle(): void;
    /** The client that is kept: whom the list is for */
    client(picked: ClientChosen | null): void;
    /** How many lists were booked */
    booked(): number;
    sound(kind: ScanSound): void;
    /** One more scan is being looked up (1), or one less (-1): until then nothing is booked */
    wait(change: number): void;
    /** The button that books the list */
    send: HTMLButtonElement;
}
