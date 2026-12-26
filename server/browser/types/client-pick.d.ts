/** A field that finds clients; count: how many fields there are, for their ids. */
declare var clientField: {
    (input: HTMLInputElement, idField: HTMLInputElement | { value?: string | number }, list: HTMLElement, on: ClientFieldHandlers): ClientField;
    count?: number;
};
/** The answer when no item was scanned before. */
declare var nothingUnbooked: Promise<ItemStatus | null>;
/** The item a customer number scanned next belongs to. find: what this scan leads to; before: the same for the scan before */
declare function unbookedAfter(find: Promise<Found | null>, before: Promise<ItemStatus | null>): Promise<ItemStatus | null>;
/** The client picked for everything scanned next. box: its first place, null for none */
declare var clientPick: {
    (box: Element | null, look?: ClientPickLook | null, on?: ClientPickHandlers | null, store?: ClientPickStore | null): ClientPick;
    /** So many ms without a scan let go of the client. */
    IDLE: number;
    /** Forgets the clients kept in this tab for other accounts; without mine, all of them. */
    forget(mine?: string | null): void;
};

interface ClientFieldHandlers {
    chosen?(client: ClientChosen): void;
    failed(message: string): void;
    /** A scanner typed a code into the field: gives what takes the client once it is found. */
    scan?(): (client: ClientChosen) => void;
}
interface ClientField {
    close(): void;
    /** Looks for what is in the field. */
    search(): void;
}
/** Keys that came as fast as those of a scanner. early: what came right before them; at: the time of the last one */
interface ClientFieldScan {
    code: string;
    early: string;
    at: number;
}
