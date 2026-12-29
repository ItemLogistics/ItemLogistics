/** What is entered about the order in the window; only for who may book. */
declare var orderEdit: OrderEdit;
interface OrderEdit {
    /** Whether something is entered that is not saved */
    isChanged(): boolean;
    /** Saves what was changed; false: not saved, and the window says why. */
    save(): Promise<boolean>;
    /** A scan was taken, and the field it was typed into has its text back: "For" gets its client back too. */
    taken(): void;
    /** A code scanned into "For" before the order is saved: the client with this number is chosen; any other code is refused. */
    scanned(code: string): void;
    /** Says that a scan was not taken: save first, or scan it again. */
    refuse(): void;
}
/** A field for a location: typed, chosen from the list, or the label of a location scanned into it. own: one that counts beside those of the page */
declare var orderPlaceField: (field: HTMLInputElement, own?: () => OrderPlace | null) => OrderPlaceField;
/** A booking that is booked once, also when it is sent again as it got no answer (orderWindow.book). body: without a requestId */
declare var orderSend: <Answer>(path: string, body: object) => Promise<OrderBooked<Answer>>;
