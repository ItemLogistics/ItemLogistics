// The seals on cases and servers (#460): what the server says about one, and what the scripts of the module offer the others. The scripts are only
// there while the module is on.

type SealOutcome = 'Broken' | 'Opened';
/** What a row says of the seal of its piece; broken: it has ended, and outcome says how */
interface SealMark {
    readonly number: string;
    readonly state: 'intact' | 'unchecked' | 'broken';
    readonly outcome?: SealOutcome;
}
/** One seal, whatever became of it. */
interface SealEntry {
    readonly id: number;
    readonly number: string;
    readonly sealedAt: string;
    readonly sealedBy: string;
    readonly lookedAt: string;
    readonly lookedBy: string;
    readonly endedAt?: string;
    readonly endedBy?: string;
    readonly outcome?: SealOutcome;
}
/** GET /api/seals/{id}, the id of its piece */
interface SealListed extends SealEntry {
    /** It is on the piece now. */
    readonly valid?: true;
}
/** The last seal of a piece */
interface UnitSeal extends SealEntry, SealMark {
    readonly outcome?: SealOutcome;
    /** The last answer, or the number itself, can be taken back. */
    readonly canTakeBack?: true;
    /** Its piece goes to a check place when it comes back. */
    readonly mustCheck?: true;
}

/** The seal a refused booking is about */
interface SealAskedAbout {
    readonly id: number;
    readonly number: string;
    readonly unitId: number;
    /** Where the piece can go when it is broken */
    readonly places?: readonly SealPlace[];
    /** It ended already: only the place is asked for. */
    readonly mustCheck?: true;
}
interface SealPlace {
    readonly id: number;
    readonly name: string;
    readonly inCheck: number;
}
/** 409 of a booking, or 400 of a list (seal: its answer is missing; opens: it has to be opened first) */
interface SealQuestion {
    readonly error: string;
    readonly ask?: UnitQuestion['ask'];
    readonly choices?: readonly UnitChoice[];
    readonly seal?: SealAskedAbout;
    readonly opens?: SealAskedAbout;
}

/** The questions about a seal (seal-ask.js) */
interface SealAsk {
    /**
     * Sends a booking like apiSend. When the server asks about a seal, that question stands in place of `place`, and the booking goes on with the
     * answer. null: it was cancelled, or a seal was opened, and nothing is booked. name: what the message calls the piece.
     */
    send(url: string, body: object, place: Element | null | undefined, name?: string): Promise<Response | null>;
    /** What to say after this answer, when a seal was asked about or the piece went to a check place; null: what is said without one */
    said(answer: Response): string | null;
    /** Asks whether the seal is to be opened, in place of `place`, and opens it; why: the refusal that says so first. false: it was cancelled. */
    open(seal: { readonly id: number; readonly number: string }, place: Element, why?: string): Promise<boolean>;
    /** Whether this code is dealt with here: a question is open, or a field for the number of a seal. */
    holds(code: string): boolean;
    /** Whether one of them is open. */
    isBusy(): boolean;
    /** The field for the number of a seal that is open now */
    takes(field: HTMLInputElement): void;
    /** What a code was found as: a seal number that is no longer valid is said at its piece. */
    scanned(items: readonly ItemRow[]): void;
    /** That hint for a piece, '' without one: of the last scan, or for a row of a list of the last scan of its piece */
    hint(unit: { readonly id: number; readonly seal?: SealMark }, isRow?: boolean): string;
    /** The classes of the buttons and fields on this page */
    readonly look: { readonly btn: string; readonly go: string; readonly input: string };
}

/** The seal of a piece (unit-seal.js) */
interface UnitSealParts {
    /** For its card; null: there is nothing to say or to do. on: only for those who may change it */
    card(unit: ItemUnit, on?: UnitSealHandlers | null): HTMLElement | null;
    /** Below each row of a list of pieces ([data-piece]), with the badge in the row */
    rows(list: HTMLElement, pieces: readonly UnitRow[], on: UnitSealHandlers | null): void;
    /** The state of a seal in a word, as markup; '' for a piece that was never sealed */
    badge(unit: { readonly seal?: SealMark } | null | undefined): string;
}
interface UnitSealHandlers {
    /** Runs a change, shows what it says or why it was refused, and reads the piece again; null: it was cancelled. what: its name, the same for the same change */
    run(what: string, send: () => Promise<string | null>): void;
    /** Whether the visitor can open the barcode sheet and print the label of the seal */
    readonly manages?: boolean;
    /** A field that something was typed into is gone. */
    left?(): void;
}
/** Where a booking of the inventory asks about a seal, and what the message calls its piece */
interface SealPlaceAsked { at: Element | null | undefined; name: string }

/** One answer to a question about a seal; mark: its data-seal-answer */
interface SealChoice { readonly text: string; readonly more?: string; readonly go: () => void; readonly isMain?: boolean; readonly mark: string }
/** What such a question shows and asks: its lines, and the choices one after the other */
interface SealAsking<Answer> {
    /** Of the seal it is about; null: it is about no number */
    readonly number: string | null;
    readonly lines: readonly string[];
    /** answer: ends the question; show: other choices in place of these; say: a line below them */
    choices(answer: (value: Answer) => void, show: (choices: readonly SealChoice[], lines?: readonly string[]) => void, say: (text: string) => void): readonly SealChoice[];
    /** The note of the booking so far; undefined: it takes none */
    readonly note?: string;
}
interface SealAnswered<Answer> { readonly value: Answer; readonly note: string | undefined }
/** The question that is open */
interface SealAskOpen {
    readonly box: HTMLElement;
    readonly number: string | null;
    /** Gone without an answer */
    readonly end: () => void;
}
interface SealSaid {
    readonly isIntact: boolean | null;
    /** Its check place; undefined: it stays where it is, or goes into stock */
    readonly place?: SealPlace;
}
/** Where a piece went that could not go into stock: the answer of a return, or of a list */
interface SealWentTo { readonly inCheck?: { readonly name: string } | NonNullable<ScanMoved['inCheck']> }
/** The body of a booking that may ask */
type SealFields = Record<string, unknown> & { readonly rows?: readonly Record<string, unknown>[] };

/** What both kinds of a piece have, on its card and in a list */
type SealPiece = Pick<ItemUnit, 'id' | 'serialNumber' | 'state' | 'record' | 'seal'>;
/** What can be done with the seal of a piece; past: its earlier seals are shown */
type SealAct = 'put' | 'look' | 'open' | 'after-all' | 'wrong' | 'past';
