// top level: goes when the script is TypeScript
/** Opens the window for a new item, with what is known of it already. */
declare function openAddItemModal(known?: { name?: string; sku?: string }): Promise<void>;
