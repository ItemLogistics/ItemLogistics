/** The translation of an English text; {0}, {1} ... stand for the values, which are put in as they are. */
declare function t(text: string, ...values: unknown[]): string;
/** The text for a number of things: "one" for exactly 1, otherwise "many". {0} is the number, the values begin with {1}. */
declare function tn(count: number | string, one: string, many: string, ...values: unknown[]): string;
/** The language for Intl and toLocaleString: the browser's own variant of the page's language, such as de-AT. */
declare var APP_LOCALE: string;
