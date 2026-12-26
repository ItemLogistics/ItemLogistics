// "Edit label sizes" on the Barcode Sheet (server/src/modules/labels/js/label-sizes.ts).

interface SharedLabelSize extends LabelSize {
    name: string;
}
/** Which labels use which size, by its name; null: none is set */
interface LabelSizeUses {
    locations: string | null;
    uncategorized: string | null;
    /** By the number of the category; only those with a size */
    categories: Record<string, string>;
}
/** What the page has of the shared sizes (modules/reports/view/barcodes.ts) */
interface SavedLabelSizes extends LabelSizeUses {
    /** Refused when somebody else has saved meanwhile */
    rev: string;
    sizes: SharedLabelSize[];
    categoryList: { id: number; name: string }[];
}
/** What POST /api/label-sizes takes. An empty field is NaN and goes out as null. */
type LabelSizesToSave = Omit<SavedLabelSizes, 'categoryList'>;

/** The fields of a size in the window */
interface LabelSizeRow {
    /** What a select refers to, so that a renamed size keeps its labels */
    key: string;
    name: HTMLInputElement;
    width: HTMLInputElement;
    height: HTMLInputElement;
    gone: boolean;
}
