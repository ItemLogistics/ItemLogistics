/** The bookings of "Scan several"; described at the top of its script. */
declare var scanSending: (list: ScanSent, on: ScanListHandlers, options?: ScanListOptions) => ScanSending;

/** A booking on its way or without an answer: what is kept of it on the page. */
type ScanListBooking = Omit<ScanKept, 'rows'>;

/** The list that is sent (scan-list.js). */
interface ScanSent {
    rows(): ScanRow[];
    build(): ScanListBooking;
    /** Empty again. back: it goes to the client picked for everything, else nowhere */
    booked(back: boolean): void;
    /** lasting: the undo stays until the next scan. */
    emptyList(lasting?: boolean): void;
    /** Shows a booking of an earlier page again. */
    fill(booking: ScanListBooking, rows: ScanRow[]): void;
    /** It is another request. asks: the machine has to be asked about now */
    anew(asks?: boolean): void;
    /** Says why nothing was booked. row: which one it is about */
    refused(why: string, row?: number | null): void;
    changed(): void;
    draw(): void;
    /** What is known of the item of a row now */
    renew(row: ScanRow, item: ItemStatus): void;
}
interface ScanSending {
    /** Why the list cannot be changed now, '' if it can; and the same for a scan */
    busy(): string;
    busyScan(): string;
    send(): void;
    discard(): void;
    /** Shows a booking left open by an earlier page. */
    reopen(): ScanOpenText | null;
    /** On its way, or asked about */
    isOut(): boolean;
    /** Without an answer, and left so by an earlier page */
    isOpen(): boolean;
    isReopened(): boolean;
}
