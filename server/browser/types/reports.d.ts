// The lists of the Reports page with filters above them (server/src/modules/reports/js/reports.ts).

/** A field of the filters: to type in, to tick or, with the two last names, to choose from. */
type ReportField = HTMLInputElement & Partial<Pick<HTMLSelectElement, 'selectedOptions' | 'selectedIndex'>>;

/** Whether a row has what a field asks for: words in small letters, a choice, or 'true' for a box that is ticked. */
type ReportFilter = (row: HTMLElement, wanted: string) => boolean;

interface FilteredReport {
    /** The ids of its fields are f-<name>-<filter>, that of its count is f-<name>-count */
    name: string;
    /** The id of the element with its rows */
    rows: string;
    /** The id of its pager; the labels have none */
    pager?: string;
    filters: Readonly<Record<string, ReportFilter>>;
}
