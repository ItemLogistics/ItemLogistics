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

interface LocationLook extends BoxLook {
    title: string;
}
interface LocationHandlers extends BoxHandlers {
    open: OpenItem;
    /** Without a message the item was moved. */
    moved(message?: string): void;
    scans: ScanSeveral | null;
}

// top level: goes when the script is TypeScript
/** Puts the item and the location into "Scan several", where the pieces that are meant can be chosen. */
declare function chooseInList(location: LocationFound, item: ItemStatus, on: LocationHandlers): void;
