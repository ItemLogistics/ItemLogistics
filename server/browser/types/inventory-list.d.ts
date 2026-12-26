/** The list of /Inventory, there while the page has one. */
declare var inventoryList: InventoryList | undefined;
/** Asks before an item is deleted; button: names it in data-item-id and data-item-name. */
declare function confirmDelete(button: HTMLElement): void;

/** Which rows a text leaves */
interface InventoryRowFilter {
    (row: HTMLElement): boolean;
    /** They only have words similar to those of the text. */
    similar?: boolean;
}
/** The form of a window that is sent by a script */
interface InventoryForm extends HTMLFormElement {
    /** Until the answer is there and the page is left */
    sending?: boolean;
}
