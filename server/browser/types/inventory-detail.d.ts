/** Shows all checkouts of the item, not only the first ones. */
declare function showAllOut(button: HTMLElement): void;

/** A row of what is out. */
interface OutRow {
    who: string;
    quantity: number;
    when: string;
    jobNumber?: string | null;
    notes?: string | null;
    serial?: string;
    /** The id of the checkout */
    record?: number;
}
