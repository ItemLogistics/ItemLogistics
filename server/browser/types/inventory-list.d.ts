/** The list of /Inventory, there while the page has one. */
declare var inventoryList: InventoryList | undefined;

// top level: goes when the script is TypeScript
/** Sends the form of a window. send makes the request and gives the page to go to; a message it fails with is shown in the window. */
declare function sendFromWindow(form: HTMLFormElement, alertEl: HTMLElement, send: () => Promise<string>): Promise<void>;
/** Shows a message in a window. */
declare function showInWindow(alertEl: HTMLElement, message: string): void;
