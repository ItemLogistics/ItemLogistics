/** The form to add and change an entry; only for Admin and Manager. */
declare var softwareForm: SoftwareForm;

/** What is typed into the form of an entry; '' for an empty field, days as yyyy-MM-dd. */
interface SoftwareTyped {
    readonly name: string;
    readonly version: string;
    readonly seats: string;
    readonly end: string;
    readonly remind: string;
    /** The number and the unit of the repeated check, as "30 0" */
    readonly check: string;
    readonly next: string;
    readonly notes: string;
}

/** A request that got no answer. */
interface SoftwareSent {
    readonly path: string;
    readonly body: object;
    /** What was typed then, to see whether anything was typed since */
    readonly typed: string;
    readonly values: SoftwareTyped;
}
