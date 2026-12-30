/** The machine a part is in and where that is. Only for a record that has installed: ask for that first, without it this fails. */
declare function whereText(record: { installed?: InstalledIn; isLost?: boolean }): string;
/** The machine as one of several to choose from. */
declare function machineChoice(installed: Pick<InstalledIn, 'machine' | 'comesBack'>): string;
/** Where a piece belongs; of one in a machine '' when it has no place */
declare function usualPlace(unit: PlaceNames & { state: UnitState }): string;
/** The same checkouts, those in machines after the others */
declare function partsLast<Checkout extends { installed?: InstalledIn }>(records: Checkout[]): Checkout[];
/** The checkout with this id if it is that of a part in a machine */
declare function installedRecord(item: ItemFigures | null, id: number): CheckoutRecord | undefined;
/** Whose machine it is and how much is in it */
declare function machineSays(machine: ClientMachine): string;
/** What is in a machine, as a list. */
declare function insideList(parts: MachinePart[], on: { row: string; open: OpenItem }): HTMLElement;
/** The parts in a filled piece, below its button in the view of an item; pressed again they are hidden. */
declare function partsBelow(itemId: number, button: HTMLElement, on: { open: OpenItem; failed(message: string): void }): Promise<void>;
/** Draws the machine of a client with what is in it. */
declare function machineCard(box: HTMLElement, machine: ClientMachine, look: { title: string; row: string }, on: { open: OpenItem }): void;
/** Takes a part out; of several it asks first how many. */
declare function takeOut(record: CheckoutRecord, on: PartsTaking): Promise<unknown>;
/** The offer to take the parts of an item out onto this shelf; null: none is in a machine. */
declare function partsOffer(location: LocationFound, item: ItemStatus, look: LocationLook, on: LocationHandlers): HTMLElement | null;

/** Installed pieces that come out together */
interface PartsGroup {
    key: string;
    /** The oldest of them */
    record: CheckoutRecord;
    quantity: number;
}
interface PartsTaking {
    /** Where the question goes */
    at: Element;
    notes?: string | null;
    look: { go: string; btn: string };
    /** Where it was pressed: a seal is asked about there (#460) */
    buttons?: Element | null;
    /** at: as buttons, or the box that asks how many */
    book(url: string, body: object, at?: Element | null): Promise<unknown>;
    /** Nothing was sent, and why */
    failed(message: string): void;
}
