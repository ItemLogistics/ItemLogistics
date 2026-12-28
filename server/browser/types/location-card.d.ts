/** Where something is, with the places around it: "Box 3, on Shelf A"; '' for none. */
declare function placeText(at: PlaceNames): string;
/** The check place of a checkout with the places around it; '' when that is gone. Only for a record that has check: ask for that first, without it this fails. */
declare function checkPlace(record: { check?: CheckMark }): string;
/** Who or what has the pieces of a checkout. */
declare function holderText(record: CheckoutRecord): string;
/** The words of the button that brings them back. */
declare function returnText(record: CheckoutRecord): string;
/** How many are with people. */
declare function outCount(item: Pick<StockNumbers, 'checkedOutCount' | 'inCheck' | 'installed'>): number;
/** HTML with the lines about pieces in check and in machines; '' without any */
declare function checkLine(item: StockNumbers): string;
/** Draws what was found for the label of a location, with what can be done there with the item scanned before. */
declare function showLocationCard(box: HTMLElement, location: LocationFound, item: ItemStatus | null, look: LocationLook, on: LocationHandlers): void;
/** The button that puts the piece of this item where its condition is kept (#455); null: there is nothing to propose. look: its classes. */
declare function putOffer(item: ItemStatus, look: string, on: PutHandlers): HTMLElement | null;

interface PutHandlers {
    /** Books the piece there: another shelf (POST /api/inventory/move), or as a row of a list (POST /api/scan/move). said: what is said once it is done */
    put(url: string, body: ScanRequest | { itemId: number; locationId: number; unitId: number }, said: string): void;
    /** "Scan several" of the page, which asks where the piece was when that is not certain; null: then there is no button */
    scans: ScanSeveral | null;
}
interface LocationLook extends BoxLook {
    title: string;
}
interface LocationHandlers extends BoxHandlers {
    open: OpenItem;
    /** Without a message the item was moved. */
    moved(message?: string): void;
    scans: ScanSeveral | null;
}
/** A piece that is only here with its own shelf */
interface LocationPiece {
    /** Of its item */
    id: number;
    name: string;
    unit: UnitName & { installed?: InstalledIn };
}
