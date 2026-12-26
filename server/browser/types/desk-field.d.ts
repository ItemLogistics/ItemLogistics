/** The desk field on every page (#199); described at the top of its script. */
declare var deskField: {
    /** scanned: as a whole, as every code is compared */
    find(text: string, scanned?: boolean): Promise<DeskFound>;
    show(text: string, found: DeskFound, keep?: boolean, add?: (() => void) | null, message?: string): void;
    say(message: string, add?: (() => void) | null | false, past?: SearchedPast | null | false, text?: string): void;
    marked(text: string): DeskHit | undefined;
    picked(): boolean;
    quiet(): void;
    clear(): void;
    /** The list of /Inventory; null on any other page */
    list: Pick<InventoryList, 'hit' | 'ask' | 'text' | 'keep'> | null;
    /** The text is a code nobody knows. */
    code(text: string | null): void;
    scanned(): string | null;
    text(): string;
};

interface DeskFound {
    hits: DeskHit[];
    /** How many are not shown, 0 if nobody knows */
    more: number;
    /** Where all of them are: text and address */
    rest: string[][];
    similar?: boolean;
    past?: SearchedPast | null;
}
