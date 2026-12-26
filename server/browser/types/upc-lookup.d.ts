/** Asks for the barcode in a field and shows the products found; the third and fourth argument mean nothing any more. */
declare function openUpcLookup(skuInputId: string, nameInputId: string, unused1?: null, unused2?: null, badgeId?: string, metadataIdInputId?: string): void;
/** Takes the product with this number of those the window shows. */
declare function applyUpcMatch(index: number): void;
/** The name of a service that knows products, as the visitor reads it. */
declare function productSource(key: string): string;

/** A lookup: what was asked, and the ids of what the chosen product goes into. */
interface UpcLookup {
    barcode: string;
    nameId: string;
    /** "Product matched" */
    badgeId: string | undefined;
    /** The field with the id of the product */
    productId: string | undefined;
}
