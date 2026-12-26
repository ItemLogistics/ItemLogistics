// The client that scans are booked on, and the fields that find one (client-pick.js, kept-client.js), for the scripts of
// several pages.

/** A client as far as a field or the bar "For: ..." knows it. */
interface ClientChosen {
    id: number;
    displayName: string;
    number?: string | null;
}

/** The classes of the bar "For: ...". */
interface ClientPickLook {
    /** Of the button that asks for a client; without it nothing is shown while nobody is picked */
    button?: string;
    bar: string;
    /** Of the row with the field, and of the field */
    ask?: string;
    input?: string;
    /** Of the × beside the name */
    close: string;
    isQuiet?: boolean;
}

interface ClientPickHandlers {
    /** After every change, null when nobody is picked; at once if somebody is. */
    changed(client: ClientChosen | null): void;
    failed?(message: string): void;
}

/** Where a client is kept beyond the open page. */
interface ClientPickStore {
    read(): (ClientChosen & { at: number }) | null;
    write(kept: (ClientChosen & { at: number }) | null): void;
}

/** The client picked for everything scanned next, let go of after 10 minutes without a scan. */
interface ClientPick {
    /** Shows it in one more place. */
    view(box: Element, look: ClientPickLook, on: ClientPickHandlers): void;
    get(): ClientChosen | null;
    /** byHand: somebody chose it, no scan did. */
    set(client: ClientChosen | null, byHand?: boolean): void;
    /** Lets go of it when its time is over; true if it did. */
    expired(): boolean;
    /** Something was scanned: the 10 minutes begin again. */
    touch(): void;
    /** When something was scanned last, and when it was used last (Date.now()) */
    scanned(): number;
    used(): number;
    /** How often it was changed by hand */
    hand(): number;
    /** Whether it was changed by hand since that number: an answer that comes only now is too late. */
    late(since?: number): boolean;
    /** Whether a client was let go of by hand since that number. */
    removed(since: number): boolean;
    /** Counts as a change by hand; what it gives back takes that back, as it was a scan. left: let go of the client, too. */
    byHand(left?: boolean): () => void;
    /** Lets go of the client. */
    release(): void;
    redraw(): void;
}

/** The client kept in this tab (kept-client.js), which also fills the form of each item that is opened. */
interface KeptClient extends ClientPick {
    /** Fills the form that is open. true: of another item, a list: only these fields */
    fill(fresh?: true | string[]): void;
    /** Kept for the next items. */
    next(client: ClientChosen, byHand?: boolean): void;
    /** Whether this field has the client kept, and nobody typed there. */
    isIn(field: Element | null): boolean;
    /** Whether the client kept was let go of since the form (or this field) got it. */
    lapsed(field?: Element | null): boolean;
}
