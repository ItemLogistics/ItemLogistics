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
/** "Scan several" on or off */
declare function termToggleList(): void;
/** Switches the camera on. ignored: a code in front of it that was read already */
declare function termStartScan(ignored?: string): void;
declare function termStopScan(): void;
declare function termToggleTheme(): void;

/** What the list of matches can choose from: the location and the client in it, and the item scanned before them that nothing was done with yet. */
interface TerminalChoices {
    location?: FoundLocation;
    client?: FoundClient;
    /** null while somebody types: such a list has only items */
    before?: Promise<ItemStatus | null> | null;
    items?: FoundChoices;
}
