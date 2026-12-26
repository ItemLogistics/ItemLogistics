/** Shows all checkouts of the item, not only the first ones. */
declare function showAllOut(button: HTMLElement): void;

/** A row of what is out. */
interface OutRow {
    who: string;
    quantity: number;
    when: string;
    jobNumber?: string | null;
    notes?: string | null;
    serial?: string;
    /** The id of the checkout */
    record?: number;
}

// top level: goes when the script is TypeScript
/** What the modules add to the view of an item; each pushes its own. */
declare const itemParts: ItemPart[];
/** That of the kits, while the module is on */
declare const kitsPart: () => ItemPart | undefined;
/** null while the window is closed or the panel empty */
declare let _currentItemId: number | null;
/** Something was booked in the window since the page was loaded. */
declare let _needsReload: boolean;
/** When the item opened last is read */
declare let _itemReady: Promise<void>;
/** The piece the item was scanned as */
declare let _currentUnit: { id: number; serialNumber?: string } | null;
/** The item to edit once the window has closed */
declare let _editNext: number | null;
declare let _detailModal: BootstrapPart | null;
/** Admin and Manager */
declare let _canWrite: boolean;
/** And Staff: hand out, take back, use */
declare let _canBook: boolean;
/** The item that is shown, null until it is read */
declare let _currentItemData: ItemDetails | null;
/** Opens an item in its view. */
declare function openItemModal(id: number, how?: ItemOpening): Promise<void>;
/** Reads the item that is shown again. */
declare function refreshModal(): Promise<void>;
/** Gives the cursor a place when the button that had it is gone. */
declare function keepCursor(): void;
/** Draws anew, and what is typed and the cursor stay. */
declare function redraw(element: HTMLElement, markup: string): void;
/** A row of what is out, as HTML. extra: below it; controls: its buttons */
declare function outRow(out: OutRow, extra?: string, controls?: string): string;
/** The first rows as HTML, with a button for the others */
declare function outRows(rows: string[]): string;
/** POST of a form to the page /Inventory?handler=, not to the API; error says why it failed. Nothing uses it: bookItem books. */
declare function apiPost(handler: string, data: object): Promise<{ success: boolean; error?: string }>;
declare function showAlert(alertId: string, message: string, type: string): void;
declare function clearAlert(alertId: string): void;
/** Shows for a moment that a number went up or down. */
declare function flashStat(elementId: string, direction: 'up' | 'down'): void;
/** Any value as text for HTML and for an attribute in double quotes. Unlike escHtml it leaves ' as it is, and null and undefined become the words "null" and "undefined". */
declare function esc(value: unknown): string;
declare function setTabVisible(tabItemId: string, visible: boolean): void;
declare function activateTab(buttonId: string): void;
