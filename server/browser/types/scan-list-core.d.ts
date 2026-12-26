/** The parts of "Scan several" that need no list on the page. */
declare var scanListCore: ScanListCore;

/** One entry under the key of the account on this device, before it is seen what it is */
type ScanStored = Partial<ScanKept> & Partial<ScanNews> | null;
