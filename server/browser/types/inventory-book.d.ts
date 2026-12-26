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

// top level: goes when the script is TypeScript
/** The second click of a double click is not for the window. */
declare function holdDoubleClicks(): void;
/** Runs a booking for the item that is open now, and says its result. what: one of the same name is not sent twice */
declare function forItem(what: string, work: (item: BookingItem) => Promise<void>, options?: BookingOptions): Promise<void>;
/** The Enter of a scanner books nothing in this window. alertId: its message */
declare function holdScans(win: HTMLElement, alertId?: string): void;
/** Puts the client into the form that is open; false: there is none that is meant. */
declare function bookFor(client: ClientChosen, byHand?: boolean): boolean;
/** Enter in the form and its button run book. */
declare function bookForm(form: HTMLFormElement, book: () => unknown): void;
declare function handleCheckOut(): Promise<void> | void;
declare function handleConsume(): Promise<void> | void;
/** Draws what is in a kit and which are out. */
declare function populateKitView(item: ItemDetails): void;
/** POST below /api/inventory/kit/; the caller names the answer. Refused with a sentence. */
declare function kitApiPost<Answer = unknown>(path: string, body: object): Promise<Answer>;
/** GET below it; null: 404, the kits module is off. Any other error is refused with a sentence. */
declare function kitApiGet<Answer = unknown>(path: string): Promise<Answer | null>;
/** usage: what was used of the consumables, null when that is not said */
declare function doKitCheckin(kitCheckoutId: number, usage: KitUsage[] | null): Promise<void>;
/** POST below /api/inventory/; the caller names the answer. It is never refused: error says why it failed. */
declare function bookItem<Answer = unknown>(action: string, data: object): Promise<{ success: boolean; error?: string; answer?: Answer }>;
/** Whether what is in the field is being booked. */
declare const isBooking: (fieldId: string) => boolean;
/** The client a consumable is used for; null until the view was opened, and for those who may not book */
declare let _forClient: ClientPick | null;
/** Says that the client was let go of and nothing was booked. */
declare const sayReleased: () => void;
