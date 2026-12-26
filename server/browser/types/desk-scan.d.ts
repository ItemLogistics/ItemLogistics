/** Whether something of the desk field is still to come: the page must not be loaded anew now. */
declare function deskBusy(): boolean;
/** While scans are looked up a promise of whether what they lead to is there, else null */
declare function deskScan(): Promise<boolean> | null;
/** Opens a hit. code: what was scanned for it. A promise if the next scan has to wait for it */
declare function deskOpen(hit: DeskHit, code?: string): Promise<void> | void;
/** What "Add Item" does for a text that finds nothing; null: not for this visitor or this text. */
declare function deskAdd(text: string, scanned?: boolean): (() => void) | null;
/** "Scan several" of the desk field */
declare function scanSeveralNow(): void;
/** Opens the scan window from the view of an item, then runs this. */
declare function scanWindowThen(run: () => void): void;
