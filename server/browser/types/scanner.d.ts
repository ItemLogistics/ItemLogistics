/** Opens the scan window, with a code it looks that up. from.item: the item that was shown when it was scanned */
declare function openScannerModal(code?: string | null, from?: { item?: ItemStatus | null }): void;
/** The scan window is being closed: the camera goes off. */
declare function closeModal(): void;
/** Empties the scan window. */
declare function resetScanner(): void;
/** Looks up what is in the field. */
declare function doManualSearch(): void;
// The choices in a list of matches
declare function pickListedLocation(): void;
declare function pickListedClient(): void;
declare function pickListedMachine(id: number): void;
/** Shows an item in the scan window. */
declare function lookupById(id: number, unit?: { id: number } | null): void;
declare function lookupBarcode(code: string): void;
/** "Scan several" on or off */
declare function toggleScanList(): void;

/** The list of matches: what it can be chosen from, the item scanned before it, and its location and its client. */
interface ScannerListed {
    items?: FoundChoices;
    before?: Promise<ItemStatus | null>;
    location?: FoundLocation;
    client?: FoundClient;
}
