/** What is agreed with a client (#461), in the words of the pages. */
declare var serviceWords: {
    /** Where an entry stands, as markup */
    state(state: ServiceState): string;
    /** A day (yyyy-MM-dd) in the language of the page */
    day(day: string): string;
};

/** GET /api/services/{id} */
interface ServiceFull extends ServiceBrief {
    readonly client: { readonly id: number; readonly name: string };
    readonly notes: string | null;
    /** What is out under it, what was lost there, and what else is out with its client */
    readonly out: readonly ServiceOut[];
    readonly lost: readonly ServiceOut[];
    readonly others: readonly ServiceOut[];
    /** The report Checked Out has a checkout of it, open or ended */
    readonly inReport?: true;
}
/** A checkout, or a kit that is out: one of the two Ids is null. */
interface ServiceOut {
    readonly recordId: number | null;
    readonly kitCheckoutId: number | null;
    readonly itemId: number;
    /** null: its row is gone */
    readonly name: string | null;
    readonly serialNumber?: string;
    readonly quantity: number;
    readonly checkedOutBy: string;
    readonly checkedOutAt: string;
    readonly isOverdue?: true;
    /** The entry it has now, only in others */
    readonly service?: ServiceNamed;
}
