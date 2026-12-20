// System.Decimal of .NET (#65 step 7, the cost and valuation routes): a sign, a 96-bit mantissa and a scale of 0 to 28,
// so 240.00 stays 240.00 and 0.1 * 3 is 0.3. Each operation gives the bits .NET's Decimal.DecCalc gives; the cases were
// checked against .NET 11 (server/test/decimal.test.ts):
//
// - Parsing (decimal.Parse, the EF text, a JSON number or a number in a JSON string): the digits as written, trailing
//   zeros kept (1.50 has scale 2), as many as fit in 96 bits and scale 28, the next digit rounded half to even;
//   too large for 96 bits: no value.
// - Add and subtract: the exact sum at the larger scale; when it needs more than 96 bits, the scale goes down as little
//   as needed, rounded half to even.
// - Multiply: the exact product at the sum of the scales, brought to 96 bits and scale 28 in the same way. Two
//   mantissas of 32 bits each with a scale above 47 give 0 (scale 0), as .NET's short path does.
// - Divide: exact at the scale of the dividend minus the divisor's (or 0): kept as it is. Otherwise as many digits as
//   fit in 96 bits and scale 28, the last rounded half to even, then trailing zeros dropped (1.0 / 4 is 0.25).
// - Text: no sign on a zero; toJson as System.Text.Json writes it (the scale kept, never an exponent), toEf as EF
//   Core's SQLite provider stores it ("0.0###########################").
// Too large a result throws a RangeError (OverflowException), a division by zero too (DivideByZeroException).

const MAX = (1n << 96n) - 1n;
const TEN = 10n;
export const MAX_SCALE = 28;

const pow10 = (n: number): bigint => TEN ** BigInt(n);

export class Decimal {
    /** The sign bit: a zero may carry it, as in .NET; it is never written. */
    readonly negative: boolean;
    readonly mantissa: bigint;
    readonly scale: number;

    /** Unchecked: from outside this file, use Decimal.of, Decimal.fromInt or parseDecimal. */
    constructor(negative: boolean, mantissa: bigint, scale: number) {
        this.negative = negative;
        this.mantissa = mantissa;
        this.scale = scale;
    }

    static of(negative: boolean, mantissa: bigint, scale: number): Decimal {
        if (mantissa < 0n || mantissa > MAX || !Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) throw new RangeError('not a decimal');
        return new Decimal(negative, mantissa, scale);
    }

    /** An int as (decimal)n: scale 0. */
    static fromInt(n: number | bigint): Decimal {
        const value = BigInt(n);
        return Decimal.of(value < 0n, value < 0n ? -value : value, 0);
    }

    get isZero(): boolean {
        return this.mantissa === 0n;
    }

    add(other: Decimal): Decimal {
        const scale = Math.max(this.scale, other.scale);
        const sum = signed(this) * pow10(scale - this.scale) + signed(other) * pow10(scale - other.scale);
        // A zero sum keeps the sign of the first operand when both have it
        const negative = sum === 0n ? this.negative && other.negative : sum < 0n;
        return fit(negative, sum < 0n ? -sum : sum, scale);
    }

    sub(other: Decimal): Decimal {
        return this.add(new Decimal(!other.negative, other.mantissa, other.scale));
    }

    mul(other: Decimal): Decimal {
        const negative = this.negative !== other.negative;
        const scale = this.scale + other.scale;
        const narrow = this.mantissa <= 0xffffffffn && other.mantissa <= 0xffffffffn;
        if (narrow && scale > MAX_SCALE + 19) return new Decimal(false, 0n, 0);
        // .NET multiplies two 32-bit mantissas apart; any wider product that is 0 is the 0 of scale 0
        if (!narrow && (this.isZero || other.isZero)) return new Decimal(false, 0n, 0);
        return fit(negative, this.mantissa * other.mantissa, scale);
    }

    div(other: Decimal): Decimal {
        if (other.isZero) throw new RangeError('Attempted to divide by zero.');
        const negative = this.negative !== other.negative;
        const natural = this.scale - other.scale;
        if (this.mantissa % other.mantissa === 0n) {
            const quotient = this.mantissa / other.mantissa;
            if (natural >= 0) return new Decimal(negative, quotient, natural);
            const scaled = quotient * pow10(-natural);
            if (scaled > MAX) throw overflow();
            return new Decimal(negative, scaled, 0);
        }
        // The quotient at a scale, and the divisor it is compared with for the rounding
        const at = (s: number): [bigint, bigint, bigint] => {
            const shift = s - natural;
            const top = shift >= 0 ? this.mantissa * pow10(shift) : this.mantissa;
            const bottom = shift >= 0 ? other.mantissa : other.mantissa * pow10(-shift);
            return [top / bottom, top % bottom, bottom];
        };
        // The largest scale whose quotient fits in 96 bits
        let scale = MAX_SCALE;
        let [q, r, bottom] = at(scale);
        while (q > MAX) {
            scale--;
            if (scale < Math.max(natural, 0)) throw overflow();
            [q, r, bottom] = at(scale);
        }
        if (r * 2n > bottom || (r * 2n === bottom && (q & 1n) === 1n)) q++;
        if (q > MAX) {
            // The rounding carried past 96 bits: one digit less, rounded again (the remainder was not zero)
            const digit = q % TEN;
            q /= TEN;
            scale--;
            if (scale < 0) throw overflow();
            if (digit >= 5n) q++;
        }
        while (scale > 0 && q % TEN === 0n) {
            q /= TEN;
            scale--;
        }
        return new Decimal(negative, q, scale);
    }

    /** -1, 0 or 1, by value (240.00 equals 240). */
    compare(other: Decimal): number {
        const scale = Math.max(this.scale, other.scale);
        const a = signed(this) * pow10(scale - this.scale);
        const b = signed(other) * pow10(scale - other.scale);
        return a < b ? -1 : a > b ? 1 : 0;
    }

    /** Math.Clamp: the bound itself (with its scale) when the value is outside. */
    clamp(min: Decimal, max: Decimal): Decimal {
        if (min.compare(max) > 0) throw new RangeError('min is greater than max');
        if (this.compare(min) < 0) return min;
        if (this.compare(max) > 0) return max;
        return this;
    }

    /** As System.Text.Json writes it (and ToString()): the digits with the scale, a sign only when not zero. */
    toJson(): string {
        const digits = this.mantissa.toString().padStart(this.scale + 1, '0');
        const whole = digits.slice(0, digits.length - this.scale);
        const text = this.scale === 0 ? whole : `${whole}.${digits.slice(digits.length - this.scale)}`;
        return this.negative && !this.isZero ? `-${text}` : text;
    }

    /** As EF Core stores it in SQLite: ToString("0.0###########################"), at least one decimal digit. */
    toEf(): string {
        const [whole, fraction = ''] = this.toJson().split('.');
        const kept = fraction.replace(/0+$/, '');
        return `${whole}.${kept === '' ? '0' : kept}`;
    }

    toString(): string {
        return this.toJson();
    }
}

const signed = (d: Decimal): bigint => (d.negative ? -d.mantissa : d.mantissa);
const overflow = (): RangeError => new RangeError('Value was either too large or too small for a Decimal.');

/**
 * An exact result brought to 96 bits and scale 28 as ScaleResult does: the fewest digits dropped, rounded half to even
 * on everything dropped; when the rounding carries past 96 bits, one digit more (rounded again).
 */
function fit(negative: boolean, mantissa: bigint, scale: number): Decimal {
    let drop = Math.max(0, scale - MAX_SCALE);
    while (mantissa / pow10(drop) > MAX) drop++;
    if (drop === 0) return new Decimal(negative, mantissa, scale);
    if (drop > scale) throw overflow();
    const power = pow10(drop);
    let q = mantissa / power;
    const r = mantissa % power;
    const half = power / 2n;
    if (r > half || (r === half && (q & 1n) === 1n)) q++;
    let s = scale - drop;
    if (q > MAX) {
        if (s === 0) throw overflow();
        const digit = q % TEN;
        q /= TEN;
        s--;
        if (digit > 5n || (digit === 5n && (q & 1n) === 1n)) q++;
    }
    return new Decimal(negative, q, s);
}

const NUMBER = /^[\t-\r ]*([+-])?(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?[\t-\r ]*$/;

/**
 * A decimal as .NET parses one (Number.TryNumberBufferToDecimal): an optional sign, digits with an optional point,
 * an optional exponent, white space at the ends (a caller that allows none checks it first). No group separators:
 * neither EF's text nor a JSON value has them. null for text that is no such number or too large.
 */
export function parseDecimal(text: string): Decimal | null {
    const m = text.match(NUMBER);
    if (m === null) return null;
    const negative = m[1] === '-';
    const intPart = m[2] ?? '';
    const all = intPart + (m[3] ?? m[4] ?? '');
    const exponent = m[5] ?? '0';
    // The digits without leading zeros, and the place of the point (the value is 0.<digits> times 10^e)
    const start = all.search(/[1-9]/);
    const digits = start < 0 ? '' : all.slice(start);
    let e = intPart.length - (start < 0 ? all.length : start);
    e = /^[+-]?0*[0-9]{1,9}$/.test(exponent) ? e + Number(exponent) : exponent.startsWith('-') ? -Infinity : Infinity;
    // A zero keeps the scale its text gives, at most 28
    if (digits === '') return new Decimal(negative, 0n, Math.min(Math.max(-e, 0), MAX_SCALE));
    if (e > 29) return null;
    let mantissa = 0n;
    let i = 0;
    // Digits (and zeros up to the point) while the value fits in 96 bits and the scale stays at most 28
    while (e > 0 || (i < digits.length && e > -MAX_SCALE)) {
        const digit = i < digits.length ? BigInt(digits.charCodeAt(i) - 48) : 0n;
        if (mantissa * TEN + digit > MAX) break;
        mantissa = mantissa * TEN + digit;
        if (i < digits.length) i++;
        e--;
    }
    const next = digits[i];
    if (next !== undefined && next >= '5' && !(next === '5' && (mantissa & 1n) === 0n && /^0*$/.test(digits.slice(i + 1)))) {
        mantissa++;
        if (mantissa > MAX) {
            mantissa = 7922816251426433759354395034n;
            e++;
        }
    }
    if (e > 0) return null;
    if (e <= -29) return new Decimal(negative, 0n, MAX_SCALE);
    return new Decimal(negative, mantissa, -e);
}
