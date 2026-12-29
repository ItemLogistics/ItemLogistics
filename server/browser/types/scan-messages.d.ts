/** The message about the scans the list did not take; described at the top of its script. */
declare var scanMessages: (look: ScanLook, page: ScanPage, openKit: (kitId: number) => void) => ScanMessages;

/** A line of the message about the scans the list did not take. */
interface ScanSeveralLine {
    names: string[];
    message: string;
    /** The kit its button opens */
    kitId: number | null;
    /** As for the alert of the page */
    type: string;
    /** The whole line, once it was shown */
    text?: string;
}
/** That message */
interface ScanSeveralProblems {
    lines: ScanSeveralLine[];
    text: string;
}

interface ScanMessages {
    /** Adds a line with the button that opens the kit. */
    kitLine(text: string, kitId: number): HTMLElement;
    /** Whether the message still lists them, and the lines it lists */
    listing(): boolean;
    lines(): ScanSeveralLine[];
    /** Names a scan that was not taken; several in one message. */
    note(name: string | null | undefined, message: string, type: string, kitId?: number): void;
    /** Named until the next scan */
    say(message: string): void;
    show(lines: ScanSeveralLine[]): void;
    /** The line of a maker's code beside a known label */
    quietText(): string;
    quiet(line: ScanSeveralLine): boolean;
    /** Lines that go, as their scans were taken after all */
    drop(gone: (line: ScanSeveralLine) => boolean): void;
    forget(): void;
}
