/** Sends a booking as apiSend does. A question of the server (409) comes back as its answer and is not thrown. */
declare function sendAsking(url: string, body: unknown): Promise<Response>;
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
