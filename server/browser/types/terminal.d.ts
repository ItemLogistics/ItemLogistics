/** Looks up what is in the field. */
declare function termSearch(): void;
/** Shows an item. */
declare function termPick(id: number, unit?: { id: number } | null): void;
// The other choices in a list of matches
declare function termPickLocation(): void;
declare function termPickClient(): void;
declare function termPickMachine(id: number): void;
/** Begins anew. */
declare function termReset(): void;
/** One more or one less in a field */
declare function termStep(id: string, by: number): void;
declare function termCheckout(): void;
/** check: they were in check; unitId: the piece that came back, when the checkout does not name it */
declare function termCheckin(recordId: number, check?: boolean, unitId?: number | null): Promise<unknown> | void;
declare function termConsume(): void;
declare function termRestock(): void;
/** "Scan several" on or off */
declare function termToggleList(): void;
/** Switches the camera on. ignored: a code in front of it that was read already */
declare function termStartScan(ignored?: string): void;
declare function termStopScan(): void;
declare function termToggleTheme(): void;

// top level: goes when the script is TypeScript
/** The element with this id */
declare function $(id: string): HTMLElement | null;
/** Any value as text for HTML */
declare var esc: (value: unknown) => string;
/** type: danger unless it says something else */
declare function showAlert(message: unknown, type?: string): void;
declare function hideAllCards(): void;
/** Reads the item on the card again, if this lookup is still the last one. */
declare function refresh(no: number): void;
/** The card asks for a name only if nobody is picked. */
declare function showPicked(): void;
/** A scanner typed a code into the field of a client: gives what takes that client. */
declare function scanIntoField(): (client: ClientChosen) => void;
/** btn: off until the answer is there */
declare function apiPost(url: string, body: object, btn?: HTMLButtonElement | null): Promise<Response>;
/** Books on the piece on the card, and says said. */
declare function termOnPiece(url: string, body: object, said: string): void;
/** The item on the card */
declare var currentItem: ItemStatus | null;
/** Stays after its card is gone, so that a location scanned next can take it */
declare var lastItem: ItemStatus | null;
/** The item scanned last if nothing was done with it yet */
declare var unbooked: Promise<ItemStatus | null>;
/** The item the fields were filled in for */
declare var cardItem: ItemStatus | null;
declare var searchInput: HTMLInputElement;
/** Goes up with each lookup: the answer to an earlier one is ignored. */
declare var lookupNo: number;
/** The last lookup of a code the camera read */
declare var cameraScan: { no: number; code: string };
/** The client everything is booked on */
declare var picked: ClientPick;
declare var scans: ScanSeveral;
