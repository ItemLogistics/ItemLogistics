/** What the page writes for the script (described at the top of services.js). */
interface ServicesPage {
    readonly open: number | null;
    readonly add?: true;
    readonly canAssign?: true;
    readonly canReport?: true;
    readonly client?: { readonly id: number; readonly name: string };
}

/** What is typed into the form of an entry; '' for an empty field, days as yyyy-MM-dd. */
interface ServiceTyped {
    readonly name: string;
    readonly number: string;
    readonly start: string;
    readonly end: string;
    readonly notes: string;
}

/** Keys that came as fast as those of a scanner. before: what the field had, null when the cursor is in none; client: the one that was chosen */
interface ServiceKeys {
    code: string;
    at: number;
    readonly place: HTMLInputElement;
    readonly before: string | null;
    readonly client: string;
}
