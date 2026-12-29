/** What the form shares with the window of an entry. */
declare var softwareWindow: SoftwareWindow;
interface SoftwareWindow {
    /** The entry as it is now; refused with a sentence. */
    read(id: number): Promise<SoftwareFull>;
    /** Shows a message in a window, and puts the cursor into the field it is about. */
    say(alert: string, message: unknown, at?: HTMLElement, type?: string): void;
    hush(alert: string): void;
    /** Opens the window of an entry. */
    show(id: number): Promise<void>;
    /** Something of this entry was changed: its window reads it again when it is open, and the list is read again once every window is closed. */
    changed(id: number): Promise<void>;
    /** A message about something in the window of an entry that was closed meanwhile */
    late(message: string): void;
    /** The sentence for a request that failed; the list is read again when it may have been carried out. */
    failed(message: unknown): string;
    day(day: string): string;
    /** How often a check comes back, such as "every 30 days" */
    every(count: number, unit: number): string;
}

/** What the page writes for the script (described at the top of software.js). */
interface SoftwarePage {
    readonly open: number | null;
    readonly add?: SoftwareKind;
}

/** Keys that came as fast as those of a scanner. before: what the field had, null when the cursor is in none */
interface SoftwareKeys {
    code: string;
    at: number;
    readonly place: HTMLInputElement;
    readonly before: string | null;
}
