/** "Scan several" on a page; described at the top of its script. */
declare var scanSeveral: ScanSeveralMaker;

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
