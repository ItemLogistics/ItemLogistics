/** S/N FXC; '' without a piece */
declare function serialText(record: { unit?: { serialNumber: string } | null }): string;
/** Inventory number: 4711; '' without one, or while the module is off */
declare function assetText(unit: { assetNumber?: string | null } | null | undefined): string;
/** The same behind the serial number in a row of a list, as HTML */
declare function assetHtml(unit: { assetNumber?: string | null }): string;
/** Whether both are about the same item and the same piece of it. */
declare function samePiece(one: ItemFigures | null, other: ItemFigures | null): boolean;
/** Only pieces with a serial number are left on the shelf. */
declare function needsSerial(item: ItemFigures): boolean;
/** The sentence that asks for one */
declare function needsSerialText(item: ItemFigures): string;
/** Where a piece is, as HTML: with an icon for one in a machine */
declare function unitState(unit: { state: UnitState; canBe?: UnitCanBe }): string;
/** Whether it can be handed out. */
declare function canTake(unit: { state: UnitState; canBe?: UnitCanBe }): boolean;
/** Why a piece in a machine cannot be handed out */
declare function installedProblem(unit: ItemUnit): string;
/** Asks in the box whether the piece was on the shelf, when that is not certain. */
declare function askThere(box: Element, unit: { canBe?: UnitCanBe } | undefined): void;
/** The answer: 0 for the shelf, null when nothing was asked or answered */
declare function saidThere(box: Element): 0 | null;
/** The card of the piece the item was scanned as. */
declare function unitCard(item: ItemFigures, can: { book: boolean; manage: boolean }, look: UnitCardLook, on: UnitCardHandlers): HTMLElement;

/** What the buttons of the card do */
type UnitCardAct = 'back' | 'link-back' | 'lost' | 'found' | 'link';
interface UnitCardLook {
    btn: string;
    /** Of "Mark Lost" */
    risk?: string;
    row: string;
}
interface UnitCardHandlers {
    /** isLinked: it is said with it that the checkout was this piece. */
    back(record: CheckoutRecord, isLinked?: boolean): void;
    found(record: CheckoutRecord): void;
    link(record: CheckoutRecord): void;
    /** Without it there is no such button. */
    lost?(record: CheckoutRecord): void;
    open: OpenItem;
}
