/** The code of the item on the card, for a new item with it */
declare var currentScannedSku: string | null;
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

// top level: goes when the script is TypeScript
/** Names a scan nothing is shown for. */
declare function nameMissed(code: string, message: unknown): void;
/** What is scanned next is not for the item before this code. */
declare function passOver(code: string): void;
/** Loads the page again, once nothing is open any more, and shows the message. */
declare function reloadPage(message?: string | null): void;
/** ignored: a code in front of the camera that was read already */
declare function startLive(ignored?: string): void;
/** Empties the card. */
declare function clearCard(title: string): void;
/** Shows what search finds: one item, a list to choose from, or "not found". */
declare function lookUp(title: string, query: string, search: () => Promise<Found | null>): void;
declare function showNotFound(query: string): void;
/** Reads the item on the card again, if this lookup is still the last one. */
declare function refreshCurrentItem(no: number): void;
/** type: danger unless it says something else */
declare function showActionAlert(message: unknown, type?: string): void;
/** Whether "Scan several" is on. */
declare function listOn(): boolean;
/** The scan window opens. one: for one item */
declare function opening(one: boolean): void;
declare var scannerIdle: HTMLElement;
declare var scannerResult: HTMLElement;
declare var bsModal: BootstrapPart | null;
/** The camera is on. */
declare var scanning: boolean;
/** The item on the card */
declare var currentItem: ItemStatus | null;
/** Stays after its card is gone, so that a location scanned next can take it */
declare var lastItem: ItemStatus | null;
declare var trail: BoxTrail;
/** The item scanned last if nothing was done with it yet */
declare var unbooked: Promise<ItemStatus | null>;
/** The item the fields were filled in for */
declare var cardItem: ItemStatus | null;
/** Something was booked: the page is loaded again once the window is closed. */
declare var _scannerDidAction: boolean;
/** Goes up with each lookup: the answer to an earlier one is ignored. */
declare var lookupNo: number;
/** The last lookup of a code the camera read */
declare var cameraScan: { no: number; code: string };
declare var skuInput: HTMLInputElement;
/** The scan window */
declare var modalEl: HTMLElement;
/** When it was used last (performance.now()) */
declare var windowUsed: number;
/** The client everything is booked on */
declare var picked: KeptClient;
/** null for those who may not book */
declare var scans: ScanSeveral | null;
