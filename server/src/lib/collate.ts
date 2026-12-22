// Texts in the order of the visitor's language, where the .NET app sorts in memory with the request's culture
// (#65 step 9): ICU's order on both sides. null comes first, as with .NET's default comparer.
export type Compare<T> = (a: T, b: T) => number;
type Text = string | null;

const cached = (options: Intl.CollatorOptions): ((lang: string) => Compare<Text>) => {
    const known = new Map<string, Compare<Text>>();
    return (lang) => {
        let compare = known.get(lang);
        if (compare === undefined) {
            const collator = new Intl.Collator(lang, options);
            compare = (a, b) => (a === null || b === null ? Number(b === null) - Number(a === null) : collator.compare(a, b));
            known.set(lang, compare);
        }
        return compare;
    };
};

/** StringComparer.CurrentCulture. */
export const cultureCompare = cached({});
/** StringComparer.CurrentCultureIgnoreCase: "apple" equals "Apple", "äpfel" does not equal "apfel". */
export const cultureCompareIgnoreCase = cached({ sensitivity: 'accent' });

/** A stable sort on a copy, by the first comparison that tells two rows apart (OrderBy, ThenBy). */
export const sortBy = <T>(rows: Iterable<T>, ...compares: readonly Compare<T>[]): T[] =>
    [...rows].sort((a, b) => {
        for (const compare of compares) {
            const order = compare(a, b);
            if (order !== 0) return order;
        }
        return 0;
    });

/** Numbers, bigints or texts by their value (texts by UTF-16 units), for sortBy. */
export const ascending = <T extends number | bigint | string>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);
export const descending = <T extends number | bigint | string>(a: T, b: T): number => ascending(b, a);
