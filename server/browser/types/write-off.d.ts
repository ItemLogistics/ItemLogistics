/** Sends a booking as apiSend does. A question of the server (409) comes back as its answer and is not thrown. */
declare function sendAsking(url: string, body: unknown): Promise<Response>;
/**
 * Sends a booking as apiSend does. When the server asks about a seal (#460), that is asked in place of the element `at`, the buttons it was pressed with. null: it was
 * cancelled there, and nothing is booked. name: what a message calls the piece
 */
declare function sendSealed(url: string, body: object, at: Element | null | undefined, name?: string): Promise<Response | null>;
/** Where the button with this call in its onclick stands, such as "doCheckin(12," */
declare function besideCall(call: string): Element | null;
/** The button that writes off a free piece or something in check, with the box it opens behind the element after() */
declare function writeOffButton(item: ItemFigures, what: WriteOffWhat, look: WriteOffLook, after: () => Element, on: WriteOffHandlers): HTMLButtonElement;
/** The same for the card of the piece the item was scanned as, or what has to happen first; null: there is nothing to say. */
declare function writeOffRow(item: ItemFigures, look: WriteOffLook, on: WriteOffHandlers): HTMLElement | null;

/** One of them: a free piece with a number, or a record in check */
interface WriteOffWhat {
    unit?: UnitName & { canBe?: UnitCanBe };
    record?: CheckoutRecord;
}
interface WriteOffLook {
    /** Of the button that opens the box, with only a sign in it if isIcon */
    open: string;
    isIcon?: boolean;
    /** Of the button in the box that books, and of the other one */
    risk: string;
    btn: string;
    input: string;
}
interface WriteOffHandlers {
    /** Books and says what came of it. true: booked; false: refused; else what the server asks first. It never fails. */
    book(url: string, body: object): Promise<UnitQuestion | boolean>;
}
