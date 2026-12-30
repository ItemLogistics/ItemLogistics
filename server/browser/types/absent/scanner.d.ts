// Only these: the Terminal has names of its own for most of the others.
declare var openScannerModal: ((code?: string | null, from?: { item?: ItemStatus | null; views?: ScanOpening }) => void) | undefined;
declare var lookupById: ((id: number, unit?: { id: number } | null) => void) | undefined;
declare var reloadPage: ((message?: string | null) => void) | undefined;
