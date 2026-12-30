// The view of an item and what the modules add to it, for the scripts of several pages (inventory-detail.js, item-panel.js,
// inventory-list.js, install.js, machine-form.js, own-number.js, search-text.js).

/** What a module adds to the view of an item and to its edit window. */
interface ItemPart {
    module: string;
    /** The view was drawn. */
    view?(item: ItemDetails): void;
    /** The edit window was filled. */
    edit?(item: EditedItem): void;
    /** Before the edit window is saved, which waits for it. Refused with a sentence: that is shown, and nothing is saved. */
    beforeSave?(): Promise<void>;
    /** Only the kits have these three (item-kits.js). */
    lostButton?(kit: KitCheckout): string;
    checkOutPanel?(): string;
    countDialog?(kitCheckoutId: number, mode: KitCountMode, lines: KitCountLine[]): void;
}

/** How an item is opened. */
interface ItemOpening {
    /** Reads it only after so many ms, when nobody went on to the next one. */
    wait?: number;
    /** One step in the list: the address of the page does not remember it. */
    isStep?: boolean;
    /** The piece it is about */
    unit?: { id: number; serialNumber?: string } | null;
}

/** Where the view of an item is shown: in a window, or beside the list. */
interface ItemView {
    el: HTMLElement | null;
    inPanel: boolean;
    isShown(): boolean;
    /** The item shown last and when; waits: it is not shown yet, as something is typed for the one before. */
    last(): { id: number; at: number; waits?: true } | null;
    show(id: number, how?: ItemOpening): void;
    /** Whether the item may be left now. If not, it asks, and go runs after a yes. id: the item that comes */
    mayLeave(go: () => void, id?: number): boolean;
    askNoMore(): void;
    back(): void;
    isPhone(): boolean;
    wide(): void;
    /** Whether something is typed for the item. */
    hasTyped(): boolean;
    /** It was deleted. */
    gone(id: number): void;
    edit(id: number): void;
    /** Something about it was booked or saved. */
    changed(id: number | null): void;
    takesCursor(): boolean;
}

/** The list of /Inventory; described at the top of inventory-list.js. */
interface InventoryList {
    /** True once the rows have the text, false if another text came meanwhile. */
    filter(text: string): Promise<boolean>;
    keep(text: string | null): void;
    /** What the rows have or get */
    text(): string;
    /** True if it goes to the list of the text. */
    ask(text: string): boolean;
    /** The row Enter opens; similar instead of id: there are only rows with similar words. */
    hit(text: string): Promise<{ id: number; similar?: undefined } | { similar: true; id?: undefined } | null>;
    move(by: number): void;
    mark(id: number | null, isSeen?: boolean): void;
    read(id: number): Promise<void>;
    /** Takes away why an item was not deleted: something was booked or saved. */
    noRefusal(): void;
    focus(id: number | null): void;
    /** null when it has no row. */
    name(id: number): string | null;
}

/** Filling a machine with "Scan several" (install.js). */
interface PartsInto {
    /** The words of its button */
    text(): string;
    /** Whether the item is a piece that can be filled. */
    fits(item: ItemFigures): boolean;
    /** The machine that was found, or null. */
    target(found: Found | FoundNothing | ItemFigures | null): ScanMachine | null;
    /** What a number typed into "Where to" stands for; null: it is that of no machine. */
    numbered(code: string): Promise<Found | FoundNothing | null>;
    /** Whether a scan found nothing at all. */
    none(found: Found | FoundNothing | null): boolean;
    /** null on a page without "Scan several". */
    button(classes: string, go: () => void): HTMLButtonElement | null;
    /** The list goes into this machine now. */
    start(machine: ScanMachine | null): void;
    /** Runs go, once the seal of the machine is open when it has one (#460). at: the button it was pressed with */
    whenOpen(machine: ScanMachine, seal: UnitSeal | undefined, at: Element, go: () => void): void;
    /** The question whether the parts come back, in the list. */
    question(list: MachineFormList): { isOpen(): boolean; draw(): void };
    /** The button "Install parts" in the view of an item without a serial number. */
    rows(section: Element, item: ItemFigures, pieces: UnitRow[]): void;
}

/** The classes of the forms for a machine. */
interface MachineLook {
    btn: string;
    chosen?: string;
    input: string;
}

/** The form for a machine that has no entry yet (machine-form.js). */
interface MachineForm {
    /** Beside "Where to" of "Scan several". list: what of that list it uses; known to scan-list.js and this script alone */
    whereTo(list: MachineFormList): { isOpen(): boolean; ask(number: string, isTyped: boolean): boolean; draw(): void };
    unknown(found: ScanAnswer, code: string): Promise<FoundNothing | null> | null;
    /** The form in the window of a client. */
    add(clientId: number, saved: () => Promise<unknown>): HTMLElement;
    /** On the card of an item: it goes above before. */
    card(item: ItemStatus, before: Element, look: MachineLook, saved: () => void): void;
}
interface MachineFormList {
    who: HTMLInputElement;
    whoId: HTMLInputElement;
    label: HTMLElement;
    person: HTMLElement;
    look: ScanLook;
    into(find: Promise<Found | FoundNothing | null>, text: string): void;
    byHand(): void;
    failed(message: string): void;
    /** Why the list cannot be changed now, '' if it can */
    busy(): string;
    target(): ScanTarget | null;
    set(machine: ScanMachine): void;
    search(): void;
    draw(): void;
    rows(): ScanRow[];
    send: HTMLButtonElement;
    changed(): void;
    /** Whether no machine can be named there now */
    off?(): boolean;
}

/** The number template chosen in a form; '' for none. */
interface OwnNumber {
    templateId(): string;
}

/** The full-text search in the browser (search-text.js). */
interface SearchText {
    /** Says whether a text has every word of this one. */
    finder(text: string): (other: string) => boolean;
    /** null when it cannot say. */
    items(text: string): Promise<(SearchedItems & { ids: number[] }) | null>;
    /** HTML with the words of the query marked */
    lit(text: string | null | undefined, query: string): string;
    past(text: string): Promise<SearchedPast | null>;
    groups(past: SearchedPast | null, query: string): HTMLElement[];
}
