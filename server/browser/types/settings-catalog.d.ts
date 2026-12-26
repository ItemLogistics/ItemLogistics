/** Puts the chosen item into the category of the window. */
declare function mgrCatAddItem(): void;
/** Gives the chosen item the tag of the window. */
declare function mgrTagAddItem(): void;

/** The two lists of the window with the items of a category, a tag or a location. */
interface CatalogItemLists {
    /** What is in it */
    items: PickedItem[];
    /** Everything else; at: where it is now, for the choice */
    others: (PickedItem & { at?: string })[];
    pieces?: { name: string; serialNumber: string }[];
}
/** What differs between these windows: ids, texts, and the handlers of the page. */
interface CatalogItemsOf {
    window: string;
    /** Of the ids in the window */
    prefix: string;
    /** The place for the name of the category, the tag or the location */
    name: string;
    /** The place for what is in it */
    list: string;
    /** Instead of a list without a row */
    nothing: string;
    /** In the choice when no item is left */
    everything: string;
    /** The handler that gives the lists, and the field that says for which one */
    reads: string;
    key: string;
    /** The handler that puts an item in or takes it out, and its fields besides the item */
    sets: string;
    change(key: string, isIn: boolean): Record<string, string>;
    lists(answer: unknown): CatalogItemLists;
    /** After a change that was saved */
    changed?(): void;
}
interface CatalogItemWindow {
    /** key: what the handlers know it by, the id or the name */
    open(key: string, name: string): void;
    /** Puts in what is chosen. */
    add(): void;
}
