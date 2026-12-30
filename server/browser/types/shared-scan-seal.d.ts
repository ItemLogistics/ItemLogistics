// The seals on cases and servers (#460) in the list of scanned items: what scan-seal.js gives scan-list.js and its parts, while the module is on.

/** The seal a row is about. */
interface ScanSealNow {
    readonly id: number;
    readonly number: string;
    /** It ended while its piece was away: that one goes into check, and nothing is asked. */
    readonly mustCheck?: true;
    /** What was said of it; not there: nothing yet */
    readonly isIntact?: boolean;
}
/** The same in what a row will do (ScanMeaning) */
interface ScanSealMeaning extends ScanSealNow {
    /** Broken in a list that goes somewhere else: it goes to the check place that is chosen above the button. */
    readonly toPlace?: true;
    /** Intact in a list to a check place, but in no view: its row can be switched to "Needs a check". */
    readonly canCheck?: true;
    /** Broken in a list into a machine: the checkout it is returned from first; null: only the server knows it */
    readonly returns?: number | null;
}

interface ScanSealParts {
    /** What a row does, with its seal in it: the answer that is missing, or where it goes by that answer */
    meaning(row: ScanRow, meaning: ScanMeaning, target: ScanTarget | null, view?: ScanView | null): ScanMeaning;
    /** Whether it goes back into stock: false when the seal is not intact, whatever was chosen for the row, true until that is said; undefined: the seal decides nothing */
    toStock(row: ScanRow): boolean | undefined;
    /** Why the list cannot be booked yet, for its button; null: not because of a seal */
    buttonText(meanings: readonly ScanMeaning[]): string | null;
    /** What goes into check in a list that goes somewhere else: how many, and the text for the button that books; null: nothing */
    apart(meanings: readonly ScanMeaning[]): { readonly n: number; readonly text: string } | null;
    /** What a row says of the seal in the request, and the list of the place for those that are broken */
    sent(row: ScanRow, meaning: ScanMeaning): Pick<ScanRequest['rows'][number], 'sealId' | 'sealIntact' | 'toStock'>;
    place(meanings: readonly ScanMeaning[]): Pick<ScanRequest, 'sealPlaceId'>;
    /** The buttons of a row, or null */
    node(row: ScanRow, meaning: ScanMeaning, look: ScanLook): HTMLElement | null;
    /** The server refused the list because of this row. What to say instead, when the row asks for the answer now; null: what the server said */
    refused(row: ScanRow, refusal: Pick<ScanRefused, 'error' | 'seal' | 'opens'>): string | null;
    /** The row is read again: item is what is known now, and the row still has what was known before */
    renewed(row: ScanRow, item: ItemStatus): void;
    /** What went into check because of a seal, counted for each place; null: the rows did not say all of it before, so each is to be named */
    counted(inCheck: NonNullable<ScanMoved['inCheck']>, rows: readonly ScanRow[], target: ScanTarget | null): string[] | null;
    /** What a list needs */
    list(how: ScanSealList): ScanSealBox;
}
/** The list, for its seals */
interface ScanSealList {
    readonly box: HTMLElement;
    rows(): readonly ScanRow[];
    target(): ScanTarget | null;
    view(): ScanView | null;
    draw(): void;
    /** Another list than before, so it is another request */
    changed(): void;
    /** What is known of the item of a row now */
    renew(row: ScanRow, item: ItemStatus): void;
    remove(row: ScanRow): void;
    say(message: string): void;
    failed(message: string): void;
}
interface ScanSealBox {
    /** The check place for what is broken, above the button that books */
    readonly box: HTMLElement;
    draw(): void;
    /** Whether this click is the second one of a double click on an answer. */
    isDouble(row: ScanRow, e: MouseEvent): boolean;
    /** A button of a row or of the box was pressed. */
    act(button: HTMLElement, row: ScanRow | null, e: MouseEvent): void;
    /** Another list begins: the check places are read anew. placeId: what a kept list was sent with */
    begin(placeId?: number): void;
}
