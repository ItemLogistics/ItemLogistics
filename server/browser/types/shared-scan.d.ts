// "Scan several" for the scripts of several pages: what its list holds, and what its parts give (scan-list-core.js,
// scan-pieces.js, scan-several.js, scan-keys.js, scan-feedback.js). How each works is said at the top of its script.

/** The machine a list goes into (#11): an own one by unitId, one of a client by clientMachineId. */
interface ScanMachine {
    unitId?: number;
    clientMachineId?: number;
    /** Laptop T14 (S/N 5CG123) */
    text: string;
    /** Of an own one */
    itemId: number | null;
    /** Whoever has it */
    client: { id: number; name: string } | null;
    /** Parts that go in need the answer whether they come back, and that answer. */
    asks?: boolean;
    comesBack?: boolean;
    /** Only in Parts (#462): it stayed after a booking, and what is scanned next can be another device */
    isOffer?: boolean;
}

/** Where a list goes; without a target back to the usual places. */
interface ScanTarget {
    place?: { id: number; name: string; check?: boolean };
    person?: string;
    clientId?: number | null;
    machine?: ScanMachine;
    /** Only in Check In (#462): what a row is that has no answer of its own, back in stock or into check; not there: that is asked */
    toStock?: boolean;
}

/** Pieces that are out together, or on the shelf (id 0): the answer to whose pieces a row means. */
interface ScanGroup {
    id: number;
    /** All its checkouts */
    ids?: number[];
    /** What makes them one group: a check place or a machine */
    place?: string | null;
    check?: CheckMark;
    installed?: InstalledIn;
    /** Not there for a piece on the shelf, which has a label */
    checkedOutBy?: string;
    quantity: number;
    checkedOutAt?: string | null;
    /** When the newest of them went out */
    newest?: string;
    jobNumber?: string | null;
    /** What it belongs to of what is agreed with its client (#461) */
    service?: ServiceNamed;
    /** What it is called, when that is not who has it */
    label?: string;
    unit?: UnitName;
}

/** A row of the list. */
interface ScanRow {
    item: ItemStatus;
    quantity: number;
    /** The group somebody chose, 0 for the shelf */
    recordId?: number | null;
    /** All pieces move, not only those that come back. */
    moveAll?: boolean;
    /** Only in Check In (#462): back to its usual place, or into check; undefined: nobody has said it */
    toStock?: boolean;
    /** What was typed as the quantity and is none: the list is not sent before it is put right */
    typed?: string | null;
    /** What the server said about it */
    error?: string | null;
    /** How many were taken off as they are in the list by their serial numbers */
    less?: number;
    /** Another row says where pieces of this item come from. */
    told?: boolean;
    /** How many scans added nothing, because the row moves all pieces anyway: uncount takes back one of these first */
    moved?: number;
    /** Only in Parts (#462): scanned after a booking, it can be the next device */
    isNext?: boolean;
    /** Whether the seal with this id is intact (#460), as somebody said; and what the server said of a seal: that it asks about it, or that it has to be opened first */
    seal?: { id: number; isIntact: boolean };
    sealAsked?: SealAskedAbout;
    opens?: SealAskedAbout;
    /** The piece with the seal came into check while the row meant its return: only another scan, after the row said so, releases it from there */
    isReturned?: true;
    /** One item by itself and no list: its seal is asked about when it is booked (seal-ask.js) */
    isAlone?: true;
}

/** What a row will do. */
interface ScanMeaning {
    kind: 'refused' | 'install' | 'use' | 'check' | 'return' | 'move' | 'missing' | 'out';
    text?: string;
    /** Why it cannot be booked yet; question: that is something to answer, no error */
    problem?: string | null;
    question?: boolean;
    /** The groups to choose from, and the one that is meant */
    ask?: ScanGroup[] | null;
    record?: ScanGroup | CheckoutRecord | null;
    /** Serial numbers have to be scanned first. */
    serial?: boolean;
    canMoveAll?: boolean;
    /** It is there already. */
    here?: boolean;
    /** From the shelf without having been chosen */
    unsaid?: boolean;
    /** Only in Check In (#462): nobody has said whether it needs a check, or where */
    isOpen?: boolean;
    /** Only in Parts: whether it is a part or the next device is asked */
    isNext?: boolean;
    /** The seal of what comes back (#460), only while that module is on */
    seal?: ScanSealMeaning;
}

/** The body of POST /api/scan/move. The account the page is for is not in it: that goes as the header X-Scan-Account. */
interface ScanRequest {
    requestId: string;
    rows: { itemId: number; quantity: number; recordId: number | null; moveAll: boolean; unitId?: number; toStock?: boolean; sealId?: number; sealIntact?: boolean }[];
    locationId: number | null;
    check: boolean | null;
    to: string | null;
    clientId: number | null;
    jobNumber: string | null;
    /** What it belongs to of what is agreed with the client (#461), only when that was chosen */
    serviceId?: number;
    /** The machine the list goes into: an own one, or one of a client. The server skips a name it does not know. */
    intoUnitId?: number;
    intoClientMachineId?: number;
    comesBack?: boolean;
    /** What the list is for (#462); not there: everything, as ever */
    view?: ScanView;
    /** The check place for what has a broken seal (#460), when the list goes somewhere else */
    sealPlaceId?: number;
}

/** A booking on its way or without an answer, kept on this device. */
interface ScanKept {
    /** When it was sent (Date.now()) */
    at: number;
    /** How many it books */
    n: number;
    target: ScanTarget | null;
    body: ScanRequest;
    rows: ScanRow[];
}

/** What of the account is open when the page opens. */
interface ScanOpen {
    booking: ScanKept | null;
    /** How many more wait */
    more: number;
    /** Those too old to send again, which were removed */
    old: ScanKept[];
}

/** What became of a booking, told to the other tabs. */
interface ScanNews {
    news: 'booked' | 'discarded' | 'refused';
    requestId: string;
    reason: string | null;
}

/** The bookings kept on this device, by the key of the account. */
interface ScanKeeping {
    open(key: string, now: number): ScanOpen;
    /** False if the device does not keep it. */
    save(key: string, kept: ScanKept): boolean;
    has(key: string, requestId: string): boolean;
    size(key: string): number;
    forget(key: string, requestId: string, news?: ScanNews['news'] | null, reason?: string | null): void;
    /** The news about a booking in a new value of the key, or null. */
    heard(value: string | null, requestId: string): ScanNews | null;
    forgetAll(key: string): void;
}

type ElementAttributes = Record<string, string | number | boolean | null | undefined>;
type ElementChild = Node | string | number | null | undefined;

/** The classes of the parts of the list. */
interface ScanLook {
    btn: string;
    chosen?: string;
    remove: string;
    input: string;
    big: string;
    close: string;
}

interface ScanRequests {
    signedOut(): string;
    otherAccount(): string;
    /** Whether this failure says that the booking was not reached */
    savedNothing(message: string): boolean;
    /** Books the list. Refused: { error, row, discarded, asks }; else a text */
    send(body: ScanRequest): Promise<ScanMoved>;
    /** Asks whether it was booked; if not, it never will be. */
    discard(requestId: string): Promise<ScanBooking | null>;
}

interface ScanListCore {
    /** The most rows the server takes at once, the days it knows a booked list, and the beginning of the keys on this device */
    MAX: number;
    DAYS: number;
    PREFIX: string;
    keeping: ScanKeeping;
    /** view, here and below: what the list is for (#462); without one as ever */
    meaning(row: ScanRow, target: ScanTarget | null, view?: ScanView | null): ScanMeaning;
    count(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): number;
    buttonText(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): string;
    /** Whether nobody has said yet who gets it. */
    isOpen(target: ScanTarget | null, view?: ScanView | null): boolean;
    /** body: what was sent, for a list that says how much of it goes into check */
    doneText(n: number, target: ScanTarget | null, body?: ScanRequest): string;
    request(requestId: string, rows: ScanRow[], target: ScanTarget | null, jobNumber: string | null, serviceId?: number | null, view?: ScanView | null): ScanRequest;
    /** The requests about a list, in the name of the account the page is for */
    requests(account: string, accountName: string): ScanRequests;
    /** What the page says about the bookings that are open; null: nothing. */
    openText(open: Pick<ScanOpen, 'more' | 'old'>): ScanOpenText | null;
    /** An element with its attributes and children; text stays text. */
    h<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, attributes?: ElementAttributes | null, ...children: ElementChild[]): HTMLElementTagNameMap[Tag];
    icon(name: string): HTMLElement;
    isCounted(row: ScanRow): boolean;
    rowNode(row: ScanRow, at: number, target: ScanTarget | null, look: ScanLook, locked: boolean, view?: ScanView | null): HTMLElement;
    /** The buttons to choose which group is meant. */
    choices(meaning: ScanMeaning, look: Pick<ScanLook, 'btn' | 'chosen'>): HTMLElement;
    flash(node: HTMLElement): void;
    newId(): string;
    setQuantity(row: ScanRow, value: string | number): void;
    settle(rowsBox: Element, drawn: ScanRow[], locked: boolean): void;
    groupsOf(item: ItemFigures): ScanGroup[];
    named(groups: ScanGroup[], id: number | null | undefined): ScanGroup | null;
    /** Not set aside in a prepared order, which no row books */
    notAside(group: ScanGroup): boolean;
    /** Asks which group is meant. */
    whose(meaning: ScanMeaning): ScanMeaning;
    /** How many are on the shelf without a serial number */
    free(item: ItemStatus): number;
    fromShelf(meaning: ScanMeaning, row: ScanRow): ScanMeaning;
    /** Why this group does not have as many; null: it does. */
    tooMany(row: ScanRow, record: ScanGroup | CheckoutRecord): string | null;
    /** Whether the shelf is an answer to whose pieces are meant. */
    takesShelf(row: ScanRow, target: ScanTarget | null, view?: ScanView | null): boolean;
}
interface ScanOpenText {
    text: string;
    warning: boolean;
}

interface ScanPieces {
    /** Drill (S/N FXC) */
    title(item: { name: string; unit?: { serialNumber: string } | null }): string;
    /** Whether the row is about the same item and piece. */
    same(row: ScanRow, item: { id: number; unit?: { id: number } | null }): boolean;
    /** Whether the piece can be one of this group. */
    fits(unit: ItemUnit, group: ScanGroup): boolean;
    choice(group: ScanGroup): ScanGroup;
    /** Set aside in a prepared order: a row about it is refused. */
    inOrder(group: ScanGroup | CheckoutRecord): boolean;
    /** Why, as the server says it */
    aside(item: { name: string; unit?: { serialNumber: string } | null }, group: ScanGroup | CheckoutRecord): ScanMeaning;
    /** Parts that stay with a client in a machine, and what is set aside: meant only when it is chosen. */
    stays(group: ScanGroup): boolean;
    /** The groups to choose from, null when there is nothing to choose. */
    offered(ask: ScanGroup[]): ScanGroup[] | null;
    notThere(item: ItemFigures): string;
    isLost(unit: UnitName): string;
    /** Why a piece that is on this checkout is not on the shelf, as the server says it */
    heldBy(item: ItemFigures, group: ScanGroup | CheckoutRecord): string;
    /** Somebody has it: it is not in check, installed or set aside. */
    isLoan(group: ScanGroup | CheckoutRecord): boolean;
    /** Is in a machine now; and whether a list for this view brings things back: Check In and Take Out (#462) */
    isPart(group: ScanGroup | CheckoutRecord): boolean;
    isBack(view: ScanView | null | undefined): boolean;
    /** Check In: whether a row goes back to its usual place; undefined: nobody has said it */
    toStock(row: ScanRow, target: ScanTarget | null): boolean | undefined;
    /** meaning of a row in Check In */
    comesBack(row: ScanRow, target: ScanTarget | null, view: ScanView): ScanMeaning;
    where(row: Pick<ScanRow, 'item' | 'told'>, groups: ScanGroup[]): ScanPieceWhere;
    /** Why a free piece is not on the shelf; nothing: it may be there. */
    away(item: ItemFigures): string | null | undefined;
    openText(ask: ScanGroup[], holder: (record: ScanGroup) => string): string;
    shelfOf(item: ItemStatus, isFree: boolean): ScanGroup | null;
    question(item: ItemFigures): string;
    meaning(row: Omit<ScanRow, 'quantity'>, target: ScanTarget | null, groups: ScanGroup[]): ScanMeaning;
    /** Takes off the rows by SKU what is in the list by serial number. */
    lower(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): void;
    without(rows: ScanRow[], unitId: number, view?: ScanView | null): ScanRow[];
    lessText(row: ScanRow): string;
}
/** Where a free piece can be. */
interface ScanPieceWhere {
    /** The group of its only place, null for the shelf; not there: it can be at several */
    sure?: ScanGroup | null;
    held?: ScanGroup | null;
    of?: ScanGroup[];
    /** Only the server can say it. */
    open?: boolean;
    problem?: string | null;
}

/** What a scan field gives: whether what was there is undecided, and when it is over. */
interface ScanFieldState {
    undecided(): boolean;
    ended(): Promise<void>;
}
/** decided: true if the field was typed over or emptied by hand before; n is how many of the early keys belong to the code. */
type ScanDecided = (n: number) => boolean;

interface ScanKeys {
    /** Takes the keys of a scanner on a page while isActive() says so. */
    (isActive: () => boolean, on: { code(code: string): void; typed(append: boolean): void; field: HTMLInputElement; enter?(): boolean }): void;
    /** What the field had before the scan that is being typed into it; null: no scan is. */
    before(field: HTMLInputElement, now: number): string | null;
    /** A field that takes scans itself. State is what the page wants back after a scan (its state()). */
    field<State extends { value: string }>(field: HTMLInputElement, on: {
        scan?(code: string, early: string, decided?: ScanDecided): void;
        state(): State;
        back(state: State): void;
        /** What it gives back is undone when the key was one of a scan. */
        typed?(): (() => void) | false | void;
        /** The field was left while this was undecided: true if it still has what was typed over or emptied by hand. */
        left?(): boolean;
    }): ScanFieldState;
    /** Whether a code looks like that of a maker (EAN, UPC). */
    maker(code: string, format?: string): boolean;
    /** Reads one key after the other and says which were a scan. */
    reader(): ScanKeyReader;
    /** What a field does with keys: none (no field), skip, own (takes scans itself) or field. */
    kind(element: Element | null): 'none' | 'skip' | 'own' | 'field';
}
interface ScanKeyReader {
    /** before: what the field had, null when no field has the cursor. fast: it came as fast as a scanner types; ended: the keys before it, when it did not */
    key(key: string, at: number, place: HTMLInputElement | null, before: string | null): { fast: boolean; ended: ScanBurst | null };
    /** The scan that an Enter ended, or null. */
    enter(at: number): ScanBurst | null;
    reset(): void;
    /** The keys since the last Enter, also when they are no scan */
    open(): ScanBurst | null;
}
/** Keys typed one after the other. */
interface ScanBurst {
    code: string;
    /** When the last of them came */
    at: number;
    /** Where the first was typed, and what that field had; null: no field had the cursor */
    place: HTMLInputElement | null;
    before: string | null;
    /** Some of them were held back from the page. */
    held?: boolean;
}

/** ok: taken; bad: somebody has to look. */
type ScanSound = 'ok' | 'bad';
interface ScanFeedback {
    /** The tones of each sound; their form is known to scan-feedback.js alone. */
    SOUNDS: Record<ScanSound, unknown>;
    play(kind: ScanSound): void;
    /** One sound after the other: gives when the next one of so many ms begins. */
    queue(): (now: number, ms: number) => number;
    length(sound: unknown): number;
    /** Readies the sound, which a browser allows only after a tap or a key. */
    wake(): void;
}

/** A code the camera counted. */
interface ScanSeen {
    code: string;
    at: number;
    known: Promise<boolean>;
    item: Promise<{ id: number; piece: boolean } | null>;
    /** How many lists were booked when it went into the list */
    list?: number | null;
    /** It added nothing, because its row moves all pieces anyway. */
    isIdle?: boolean;
}

/** The list of "Scan several". */
interface ScanList {
    /** False when it did not take the item. */
    add(item: ItemStatus, scan?: ScanSeen | null, from?: { quantity: number; recordId: number | null }): boolean;
    /** Whether there is a row about this item, or this piece of it. */
    has(item: { id: number; unit?: { id: number } | null }): boolean;
    /** Takes back what this scan counted. */
    uncount(item: ItemStatus, scan: Pick<ScanSeen, 'isIdle'>): void;
    /** The row of this item or piece goes: it was scanned again and does not fit the view any more. */
    without(item: ItemStatus): void;
    setPlace(location: LocationFound): boolean;
    setMachine(machine: ScanMachine): boolean;
    /** keep: "Where to" stays when it has something else than a client. */
    setClient(client: ClientChosen | null, keep?: boolean): void;
    /** Whether what was found for a typed text is still what "Where to" waits for. */
    typedIn(text: string, found: Found | FoundNothing | null): boolean;
    /** Asks whose machine a number is that nobody has; false: not here. */
    ask(number: string, isTyped: boolean): boolean;
    target(): ScanTarget | null;
    /** Once it is certain whether "Where to" is typed in by hand. */
    typed(): Promise<void>;
    size(): number;
    /** Why it cannot be changed now, '' if it can; and the same for a scan */
    locked(): string;
    lockedScan(): string;
    /** Shows a booking left open by an earlier page. */
    reopen(): ScanOpenText | null;
    /** What it is for (#462); null: everything */
    view(): ScanView | null;
    /** An empty list begins for this, with a "Where to" of its own. */
    begin(view: ScanView | null): void;
    /** Reads the rows of an item again. */
    renew(id: number): void;
    /** Check In: the check place and what a row without an answer is; the answer for such rows and for those to come, and what it is; whether a row goes into check */
    aim(target: ScanTarget | null): void;
    answer(toStock: boolean): void;
    answered(): boolean | null;
    isChecking(): boolean;
    /** How many it books, whether it could be booked now, and books it */
    count(): number;
    isReady(): boolean;
    send(): void;
    draw(): void;
}

/** Where a code comes from (scan-several.js take). */
interface ScanFrom {
    camera?: boolean;
    /** The other codes of its picture, and of the last moment */
    frame?: string[];
    near?: string[];
    format?: string;
    counted?: string[];
    seen?: ScanSeen;
    beside?: ScanSeen[];
    /** Chosen among several matches */
    chosen?: boolean;
    code?: string;
    /** Typed into "Where to"; typed: by hand */
    into?: boolean;
    typed?: boolean;
    /** Typed by hand anywhere: whoever did it can choose among similar names. */
    isByHand?: boolean;
}

/** What the page does around the list. */
interface ScanPage {
    alert(message: string, type?: string): void;
    hide(): void;
    alertBox: HTMLElement;
    picked: ClientPick;
    field: HTMLInputElement;
    active(): boolean;
    begin(): void;
    pick(found: FoundChoices, query: string): void;
    clear(): void;
    switched(on: boolean): void;
    openKit(kitId: number): void;
    done?(): void;
    /** For the scan views, while their module is on (#462) */
    views?: ScanPageViews;
}

/** "Scan several" of a page. */
interface ScanSeveral {
    list: ScanList;
    on(): boolean;
    /** How many scans are being looked up, and when none is any more */
    waiting(): number;
    settled(): Promise<unknown>;
    /** Whether the message still lists scans that were not taken. */
    listing(): boolean;
    client(client: ClientChosen | null): void;
    /** How often it was switched */
    switches(): number;
    toggle(): void;
    take(find: Promise<Found | FoundNothing | null>, query: string | null | undefined, from?: ScanFrom): void;
    code(text: string): void;
    camera(text: string, picture?: string[], near?: string[], format?: string, counted?: string[]): void;
    /** Names a scan whose answer came after the switch. */
    switchedAway(name: string | null | undefined): void;
    start(): void;
    /** Whether a booking waits for its answer. */
    open(): boolean;
    /** The window was opened for one item. */
    one(): void;
    /** Names a booking that is open while one item is shown. */
    held(): void;
    /** The scan views (#462); null while their module is off */
    views: ScanSwitch | null;
}
type ScanSeveralMaker = (box: HTMLElement, look: ScanLook, page: ScanPage) => ScanSeveral;

/** The scan field of a prepared order (order-scan.js) */
interface OrderScan {
    /** A code that was scanned somewhere else in the window; false: nothing can be set aside now, and it was not taken. */
    code(code: string): boolean;
    /** When all scans up to now are booked: why the order cannot be handed over or cancelled yet, '' for nothing */
    settled(): Promise<string>;
}
