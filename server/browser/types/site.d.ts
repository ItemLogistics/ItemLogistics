/** A time in UTC as the page's language and time zone write it; '' for none. fmt: 'date', the day alone, unless it says something else. */
declare function fmtUtc(utc: string | Date | null | undefined, fmt?: SiteTimeFormat | null): string;
/** Writes the text of every <time class="js-dt" datetime>, those in root or on the whole page. */
declare function hydrateDates(root?: ParentNode): void;
/** Any value as text for HTML, also in an attribute. */
declare function escHtml(value: unknown): string;
/** Shows or takes away the line "Nothing matches" beside a list, with a button that calls clear. */
declare function showNoMatch(list: Element, none: boolean, clear: () => void): void;
/** The whole number of pieces a field says, at least `least` (1); null: it says none. */
declare function piecesFrom(text: string, least?: number): number | null;
/** The sentence for a field that says none. */
declare function noQuantity(): string;
/** Whether a date that is seen on the page is typed incompletely or does not exist, so that its field has no value. */
declare function isWrongDate(field: HTMLInputElement): boolean;
/** The sentence for a device without a connection. */
declare function noConnection(): string;
/** The sentence for a request that got no answer: it may have been carried out all the same. */
declare function noAnswer(): string;
/** The sentence for something to read that could not be loaded. */
declare function noServer(): string;
/** fetch with the sign-in; refused with a sentence when there is no answer, or when the visitor was signed out. */
declare function apiFetch(url: string, options?: RequestInit): Promise<Response>;
/** GET, with the answer read as JSON: the caller names what it is, with null when the body can be empty. Refused with a sentence. */
declare function apiGet<Answer = unknown>(url: string): Promise<Answer>;
/** POST with a body as JSON; refused with the sentence of the server or one of ours. kept-client.js puts one in its place that also lets the 10 minutes begin again. */
declare function apiSend(url: string, body: unknown): Promise<Response>;
/** POSTs a change of a row of a list and loads the list again; when that is refused, alert says why. */
declare function changeRow(url: string, alert: Element, load: () => Promise<void>, body?: object): Promise<void>;
/** Copies the text of a field or an element. false: the browser did not, the text is selected and a message says so. */
declare function copyText(from: Element): Promise<boolean>;
/** Writes a message into an alert, with a way to sign in when that has ended. */
declare function fillAlert(alert: Element, message: unknown): void;
/** Whether the page is being left by signing out. */
declare function signingOut(): boolean;
/** What there is to know about an item, with unit about this piece of it; null: there is no such item. */
declare function itemStatus(id: number, unit?: { id: number } | null): Promise<FoundItem | null>;
/** The items for a text; words: each word for itself, as somebody typed it, not as a code. */
declare function searchItems(text: string, words?: boolean): Promise<FoundChoices>;
/** The one item with the text in its name, or those to choose from; null: that one was deleted meanwhile. */
declare function findItemsByName(text: string, words?: boolean): Promise<FoundItem | FoundChoices | null>;
/** Everything a code can stand for; null: nothing has it. words: as for searchItems. */
declare function findItems(code: string, words?: boolean): Promise<Found | null>;
/** The location with this label; null: none has it. */
declare function findLocation(code: string): Promise<FoundLocation | null>;
/** The text, for a product code in both of its forms, with and without a zero in front. */
declare function inBoth(code: string): string;
/** Whether a code is that on the label of a location. */
declare function isLocationLabel(code: string): boolean;
/** While isActive says so, the keys of a scanner go into this field, wherever the cursor is. */
declare function sendScansTo(input: HTMLInputElement, isActive: () => boolean): void;
/** What it gives back says whether an Enter at this time (event.timeStamp) ended a scan into the field. */
declare function scanEnds(input: HTMLInputElement): (at: number) => boolean;
/** The line about maintenance that is due or going on; null: nothing to say. */
declare function maintenanceWarning(item: Pick<ItemFigures, 'maintenanceOut' | 'nextMaintenanceDue'>): SiteMaintenanceWarning | null;
/** The address of the picture for a GHS pictogram, null for an unknown one. */
declare function ghsPictogramImg(name: string): string | null;
/** Draws the pictograms a text names, with ; between them; gives how many. */
declare function renderPictograms(element: Element | null, text: string | null | undefined, size?: number): number;
/** Shows a signal word of a safety data sheet, or nothing without one. */
declare function applySignalBadge(element: Element | null, signal: string | null | undefined): void;
/** A message over the page. type: success unless it says something else. */
declare function showToast(message: string, type?: string): void;
/** The same after the page was loaded again. */
declare function showFlashToast(message: string, type?: string): void;
/** Opens the scan window, on a page without one the overview with it. */
declare function quickScan(): void;
/** Light or dark. */
declare function toggleTheme(): void;
/** Turns the rows of a list by pages. id: that of the bar below, without "-bar". */
declare function pgInit(id: string, containerId: string, defaultSize?: number): void;
/** So many rows on a page. */
declare function pgSz(id: string, size: number | string): void;
/** So many pages on or back. */
declare function pgGo(id: string, by: number): void;
/** Only the rows the function says yes to; null: all of them. */
declare function pgFilter(id: string, fits: ((row: HTMLElement) => boolean) | null): void;
/** Shows all rows for printing, and the pages again after it. */
declare function pgPrintAll(): void;
declare function pgRestoreAll(): void;
/** The sentence after something was used up. */
declare function consumedText(quantity: number, client: { displayName: string } | null): string;
/** The job number in a field; '' when that is empty or not there. */
declare function jobNumberFrom(inputId: string): string;
/** Empties a field for the job number, if it is there. */
declare function clearJobNumber(inputId: string): void;

/** date, time, both, or both without seconds and year */
type SiteTimeFormat = 'date' | 'datetime' | 'datetime-short' | 'time';
interface SiteMaintenanceWarning {
    text: string;
    /** The class of the alert */
    cls: string;
}

/** A list that is turned by pages */
interface SitePager {
    /** The id of the element with the rows */
    list: string;
    perPage: number;
    page: number;
    /** The filter; null: every row */
    fits: ((row: HTMLElement) => boolean) | null;
}
