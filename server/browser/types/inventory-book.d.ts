/** Checks in a kit; asks first what was used when that is counted. */
declare function handleKitCheckin(kitCheckoutId: number): Promise<void> | void;

/** The item a booking is for, also when another one is shown by the time the answer comes. */
interface BookingItem {
    id: number;
    isOpen(): boolean;
    /** What forItem knows of this booking; for its option "after" */
    booking: BookingKept;
    /** Booked. message: null when the page says it in another way; offer: what can be undone */
    done(message?: string | null, offer?: UndoOffer | null): Promise<void>;
    failed(message: string): void;
}
interface BookingKept {
    what: string;
    /** When it was pressed (performance.now()) */
    at: number;
    /** The next one has to wait. */
    isOn: boolean;
    said: string | null;
    /** Enter was pressed twice for it. */
    isTwice?: boolean;
    /** Another one was not sent because of it. */
    isRefused?: boolean;
    fields: string[];
    /** What the form had then */
    sent?: string | null | false;
    isTyped: boolean;
}
interface BookingOptions {
    lock?: string;
    /** Not again before the item was read again */
    once?: boolean;
    /** The fields it uses up, with what they have when they are empty */
    fields?: Record<string, string>;
    /** The booking that asked something first and goes on with this one */
    after?: BookingKept;
    /** It only asks the server. */
    asks?: boolean;
}
/** A press of the mouse, or of a key on a button. */
interface BookingPress {
    at: number;
    /** How long the page took to get to it */
    late: number;
    x: number;
    y: number;
    /** The markup of the button */
    button: string | undefined;
    isKey: boolean;
}
