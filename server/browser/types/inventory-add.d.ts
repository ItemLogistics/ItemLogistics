/** Opens the window for a new item, with what is known of it already. */
declare function openAddItemModal(known?: { name?: string; sku?: string }): Promise<void>;
/** Shows the fields of the kind that is chosen. */
declare function applyAddItemType(): void;
/** Looks up the safety data for the name in the window. */
declare function lookupAddSds(): Promise<void>;
/** Saves the new item. */
declare function saveAddItem(): Promise<void>;
