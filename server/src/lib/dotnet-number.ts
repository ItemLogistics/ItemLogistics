// Numbers read and written as the .NET app does (#65 step 7), checked against .NET 11 (server/test/dotnet-number.test.ts).

/**
 * int.TryParse(text) with NumberStyles.Integer and the invariant culture: white space (\t to \r and the space) at both
 * ends, one leading + or -, ASCII digits only, trailing NUL characters ignored; null when it is no int (also "30.0",
 * Arabic-Indic digits, a value outside the 32 bits).
 */
export function tryParseInt(text: string | null | undefined): number | null {
    if (text === null || text === undefined) return null;
    const m = text.replace(/\0+$/, '').match(/^[\t-\r ]*([+-]?)([0-9]+)[\t-\r ]*$/);
    if (m === null) return null;
    const value = Number(`${m[1]}${m[2]!.replace(/^0+(?=[0-9])/, '')}`);
    return value >= -2_147_483_648 && value <= 2_147_483_647 ? value + 0 : null;
}

/**
 * A double as System.Text.Json writes it: the shortest digits that read back as the same double (as JavaScript finds
 * them), in plain notation while the point is at most 17 places right of the first digit and at most 3 zeros come
 * after it, else as d.dddE+XX or d.dddE-XX (at least two exponent digits). -0 keeps its sign. JSON has no NaN or
 * infinity: those throw, as Utf8JsonWriter does.
 */
export function dotnetDouble(value: number): string {
    if (!Number.isFinite(value)) throw new RangeError('.NET number values such as positive and negative infinity cannot be written as valid JSON.');
    if (value === 0) return Object.is(value, -0) ? '-0' : '0';
    const sign = value < 0 ? '-' : '';
    const [mantissa, exp] = Math.abs(value).toExponential().split('e') as [string, string];
    const digits = mantissa.replace('.', '');
    // The value is 0.<digits> times 10^scale
    const scale = Number(exp) + 1;
    if (scale > 17 || scale < -3) {
        const e = scale - 1;
        const head = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
        return `${sign}${head}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
    }
    if (scale <= 0) return `${sign}0.${'0'.repeat(-scale)}${digits}`;
    if (scale >= digits.length) return `${sign}${digits}${'0'.repeat(scale - digits.length)}`;
    return `${sign}${digits.slice(0, scale)}.${digits.slice(scale)}`;
}
