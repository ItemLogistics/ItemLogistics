/** The list of "Scan several"; described at the top of its script. */
declare var scanList: {
    (box: HTMLElement, look: ScanLook, on: ScanListHandlers, options?: ScanListOptions): ScanList;
    meaning: ScanListCore['meaning'];
    buttonText: ScanListCore['buttonText'];
    MAX: number;
};

interface ScanListHandlers {
    /** Booked: the list is empty again. */
    done(message: string, kitsBack: ScanMoved['kitsBack']): void;
    failed(message: string): void;
    /** The search field of the page, for the cursor */
    field?: HTMLInputElement;
    /** A kit was scanned. */
    kit(item: ItemStatus): void;
    /** False stops the booking. */
    canSend?(): boolean;
    /** A scanner typed a code into one of the fields. decided: only with early keys */
    scan?(code: string, early: string, decided: ScanDecided | undefined, into: boolean): void;
    into?(find: Promise<Found | FoundNothing | null>, text: string): void;
    /** The person in "Where to" was changed by hand. */
    person?(client: ClientChosen | null): void;
    /** Each key in "Where to"; what it gives back is undone for a scan. isForm: in the form of a machine */
    typed?(isForm?: boolean): (() => void) | void;
    notice?(message: string): void;
    /** A piece was scanned that is in the list. */
    twice?(message: string): void;

    // For the scan views (#462), only while the list is for one of them
    /** Whether the row does not fit the view any more: it goes. */
    unfit?(row: ScanRow): boolean;
    /** Not to be booked now, whatever its rows say */
    holds?(): boolean;
    drawn?(): void;
    details?(item: ItemStatus): void;
    /** Where an empty list of Check In goes. */
    start?(): ScanTarget | null;
    /** The server refused the list as a whole: what it goes by may have changed. */
    outdated?(): void;
}
interface ScanListOptions {
    /** With the field for the job number */
    jobs?: boolean;
    /** The key of the bookings kept on this device, and the account with its name */
    keep?: string;
    account?: string;
    name?: string;
}
