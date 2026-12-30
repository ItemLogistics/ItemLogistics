/** Contract: Managed updates; '' without an entry, or while the module is off */
declare function serviceText(record: { service?: ServiceNamed }): string;
/** S/N FXC; '' without a piece */
declare function serialText(record: { unit?: { serialNumber: string } | null }): string;
/** Inventory number: 4711; '' without one, or while the module is off */
declare function assetText(unit: { assetNumber?: string | null } | null | undefined): string;
/** The same behind the serial number in a row of a list, as HTML */
declare function assetHtml(unit: { assetNumber?: string | null }): string;
/** The condition behind the serial number in a row of a list, as HTML; '' without one, or while there is none at all */
declare function conditionHtml(unit: { condition?: PieceCondition | null }): string;
/**
 * Gives each row of a list of pieces ([data-piece]) the button that sets its condition; nothing while there is no condition. set: null for none; saved: to be
 * called once it is stored, for offer.
 * waiting: what was chosen last for a piece and is not stored yet, undefined without such. offer: what is proposed once a condition was chosen, below the row
 */
declare function conditionRows(list: HTMLElement, pieces: UnitRow[], conditions: ConditionChoice[] | undefined, set: (unit: UnitRow, conditionId: number | null, saved: () => void) => void,
    waiting?: (unit: UnitRow) => number | null | undefined, offer?: (unit: UnitRow) => HTMLElement | null): void;
/** Whether both are about the same item and the same piece of it. */
declare function samePiece(one: ItemFigures | null, other: ItemFigures | null): boolean;
/** The item that waits for the client scanned next, once the condition of its piece is set. before: the same until now; now: the item as it is then */
declare function unbookedStill(before: Promise<ItemStatus | null>, item: ItemStatus, now: Promise<ItemStatus | null>): Promise<ItemStatus | null>;
/** Only pieces with a serial number are left on the shelf. */
declare function needsSerial(item: ItemFigures): boolean;
/** The sentence that asks for one */
declare function needsSerialText(item: ItemFigures): string;
/** Where a piece is, as HTML: with an icon for one in a machine */
declare function unitState(unit: { state: UnitState; canBe?: UnitCanBe; record?: CheckoutRecord | null }): string;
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
    /** Of the button for the condition, and of the conditions to choose from */
    set: string;
    /** Of the button that puts the piece where its condition is kept */
    put: string;
    row: string;
    off: WriteOffLook;
}
interface UnitCardHandlers extends PutHandlers {
    /** isLinked: it is said with it that the checkout was this piece. at, here and below: the buttons it was pressed with */
    back(record: CheckoutRecord, isLinked: boolean, at: Element): void;
    found(record: CheckoutRecord, at: Element): void;
    link(record: CheckoutRecord, at: Element): void;
    /** Without it there is no such button. */
    lost?(record: CheckoutRecord, at: Element): void;
    /** The piece gets this condition, null for none (#455). */
    condition(id: number | null): void;
    /** It is written off without being lost, for those who may manage (write-off.d.ts). */
    writeOff: WriteOffHandlers['book'];
    /** Without it the software of the piece is only shown (#459). */
    software?: UnitSoftwareHandlers | null;
    /** Without it the seal of the piece is only shown (#460). */
    seal?: UnitSealHandlers | null;
    open: OpenItem;
}
