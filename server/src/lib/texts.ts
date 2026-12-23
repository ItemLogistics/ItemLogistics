// Texts with values, as Texts.T(text, values) of the .NET app filled them (#65 step 7): string.Format on the translated
// text. The translator of a request (modules/texts/catalog.ts) takes the values after the literal text, which stays
// its first argument, so test/texts-used.test.ts finds every text a call uses.

/** A value of a text: a string as it is, an int as its digits (the same in every language). */
export type TextValue = string | number;

const value = (v: TextValue | undefined): string => {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
    throw new RangeError('Only strings and whole numbers are filled into texts.');
};

/**
 * string.Format(text, values) for the items {0}, {1} ... (spaces may follow the number); {{ and }} are a brace. A
 * malformed item, a lone } or a number without a value throws a RangeError (.NET's FormatException). Alignment and
 * format strings ({0,5}, {0:N2}) are not needed and throw too.
 */
export function format(text: string, ...values: TextValue[]): string {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i]!;
        if (c === '}') {
            if (text[i + 1] !== '}') throw new RangeError('Input string was not in a correct format.');
            out += '}';
            i++;
        } else if (c === '{') {
            if (text[i + 1] === '{') {
                out += '{';
                i++;
                continue;
            }
            const m = text.slice(i).match(/^\{([0-9]+) *\}/);
            if (m === null) throw new RangeError('Input string was not in a correct format.');
            const index = Number(m[1]);
            if (index >= values.length) throw new RangeError('Index (zero based) must be greater than or equal to zero and less than the size of the argument list.');
            out += value(values[index]);
            i += m[0].length - 1;
        } else out += c;
    }
    return out;
}
