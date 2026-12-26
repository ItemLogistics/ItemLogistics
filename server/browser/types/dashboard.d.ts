/** Reads the list "Available to Checkout" again. */
declare function loadAvailableItems(): void;
/** Shows the rows with the text of its field. */
declare function filterAvailItems(): void;
/** So many rows on a page. */
declare function changeAvailPageSize(size: string): void;
/** So many pages on or back. */
declare function changeAvailPage(by: number): void;
/** Turns the other lists of the overview by pages. */
declare function turnPages(): void;
