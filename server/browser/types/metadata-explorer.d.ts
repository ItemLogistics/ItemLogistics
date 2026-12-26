/** Opens the window with the stored products. */
declare function openMetadataExplorer(): void;
/** Reads the stored products again. */
declare function loadMetadataExplorer(): Promise<void>;
/** Asks the source of a product again; button: the one in its row. */
declare function mdRefresh(button: HTMLButtonElement): Promise<void>;
/** Deletes a product at the second press. */
declare function mdDelete(button: HTMLButtonElement): Promise<void>;
