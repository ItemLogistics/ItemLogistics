/** The keys of a barcode scanner; described at the top of its script. */
declare var scanKeys: ScanKeys;

/** A key typed into a field that takes scans itself. */
interface ScanKeysTyped<State> {
    key: string;
    at: number;
    /** It came GAP or more after the key before. */
    first: boolean;
    /** What the field had before it, and its text with it */
    state: State;
    after?: string;
    /** Takes back what the page did for it. */
    undo: (() => void)[];
}
