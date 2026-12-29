/** The window of a prepared order on the page Prepared Orders. */
declare var orderWindow: OrderWindow;
/** Opens it; null: for a new one. */
declare function openOrder(id: number | null): void;

interface OrderWindow {
    el: HTMLElement;
    /** The day in the time zone of the site, yyyy-MM-dd */
    today(): string;
    /** As it was read last; null: a new one, or not read yet */
    order(): OrderFull | null;
    /** The number of the order the window is about; null: a new one, or the window is closed */
    id(): number | null;
    /** The new one was saved with this number. */
    named(id: number): void;
    /** Reads the order again and shows it; null when that failed, or the window is about another one by now. */
    read(): Promise<OrderFull | null>;
    /** Says something at the top of the window: what went wrong, unless type says something else. */
    say(message: unknown, type?: 'danger' | 'warning' | 'info'): void;
    /** The same about a field, which gets the cursor. */
    sayAt(field: HTMLElement, message: string): void;
    hush(): void;
    /** A booking; refused with a sentence only when there is no answer: it may have been carried out then. */
    book<Answer>(path: string, body: object): Promise<OrderBooked<Answer>>;
    /** The lines by item. end: markup behind a line, i: its place in lines */
    list(lines: readonly OrderLine[], end?: (line: OrderLine, i: number) => string): string;
    /** What a script of the window does when the order was read; null: for a new one. */
    onShow(show: (order: OrderFull | null) => void): void;
}
type OrderBooked<Answer> = { answer: Answer; error?: undefined; question?: undefined } | { error: string; question: UnitQuestion | null; answer?: undefined };

/** What the page writes for the scripts (described at the top of orders.ts). */
interface OrdersPage {
    open: number | null;
    /** Only for who may book */
    locations?: OrderPlace[];
}
interface OrderPlace {
    id: number;
    name: string;
    /** What is put here waits for a check. */
    check?: true;
}

/** What is typed in the fields. who: the client and the name as JSON; day: '?' when it is no date */
interface OrderEntered {
    who: string;
    wanted: string;
    job: string;
    place: string;
    day: string;
}
interface OrderPlaceField {
    /** null: none is entered; undefined: there is none with this name */
    chosen(): OrderPlace | null | undefined;
    /** When a label scanned into it is looked up; false: it was not found, and the window says why. */
    settled(): Promise<boolean>;
}
/** A booking on its way, or one that got no answer */
interface OrderSent {
    requestId: string;
    /** The order it is about, null: a new one, and as JSON how the window showed it when it was sent first */
    order: number | null;
    shown: string;
    isOut: boolean;
}

/** A line that needs an answer. take: what the choice does; it says why that was refused, null for nothing */
interface OrderAsked {
    text: string;
    choices: { text: string; more?: string | null; take(): Promise<string | null> }[];
}
/** The body of a scan */
interface OrderAdding {
    requestId: string;
    itemId: number;
    unitId: number | null;
    quantity: number;
    recordId: number | null;
}
/** A code of the camera */
interface OrderSeen {
    code: string;
    at: number;
    find: Promise<Found | null>;
    /** It was the other code on a box. */
    isUsed: boolean;
    /** The order it set a piece without a number aside in */
    bookedIn: number | null;
}

/** Handing over or cancelling, with the order as the step shows it */
interface OrderStep {
    kind: 'hand' | 'cancel';
    order: OrderFull;
    place?: OrderPlaceField;
}
