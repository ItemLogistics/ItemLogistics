// A line of the activity log in the language of the page. The database keeps its English sentence (sentences.ts), byte for byte; here
// the values are read out of it and put into the translated one. What cannot be read, or can be read in two ways (a name or a note can
// have quotes in it), is shown as it is stored. In English the result is always what is stored.
//
// Two sentences of an action can fit without a doubt: "Consumed 1x 'Glue' for 'Max'" is also a use without a client of the item
// "Glue' for 'Max". Then the one that says more counts, when all its values lie within those of the other (refines).
//
// Anybody who may book can write a note of any length, so nothing here takes longer than the text is long: the note is cut off first,
// then the fixed parts of the sentence are looked for one after the other, never with one expression for all of them.
import { DEFAULT_LANGUAGE, LANGUAGES, type Texts, type Translate } from '../modules/texts/catalog.ts';
import { orderNumber } from '../stock/check-places.ts';
import { SENTENCES, TAILS, type Sentence, type Tail } from './sentences.ts';

/** A sentence as the parts between its values; a count is in the part around it, as digits, but never in the last one. */
interface Shape extends Sentence {
    readonly first: RegExp;
    readonly middle: readonly RegExp[];
    /** null: a sentence without a value */
    readonly last: string | null;
}
type Ends = readonly { readonly tail: Tail; readonly values: readonly string[] }[];
/** From where to where a value of any kind stands in the line. */
type Span = readonly [from: number, to: number];
interface Reading {
    readonly sentence: Sentence;
    readonly values: readonly string[];
    readonly spans: readonly Span[];
    /** Where the tails begin */
    readonly end: number;
    readonly ends: Ends;
}

const COUNT = '(\\d{1,10})';
function shapeOf(sentence: Sentence): Shape {
    const parts = [''], pieces = sentence.text.split(/\{\d\}/);
    // Between two pieces is a value: a count when these words follow, else a text of any kind
    pieces.forEach((fixed, i) => {
        if (i > 0 && /^(?:x | items | per kit )/.test(fixed)) parts.push(parts.pop()! + COUNT);
        else if (i > 0) parts.push('');
        parts.push(parts.pop()! + RegExp.escape(fixed));
    });
    return { ...sentence, first: new RegExp(`^${parts[0]}`), middle: parts.slice(1, -1).map((part) => new RegExp(part, 'g')), last: parts.length === 1 ? null : pieces.at(-1)! };
}
const SHAPES: ReadonlyMap<string, readonly Shape[]> = new Map(Object.entries(SENTENCES).map(([action, list]) => [action, list.map(shapeOf)]));

function find(part: RegExp, line: string, from: number): RegExpExecArray | null {
    part.lastIndex = from;
    return part.exec(line);
}
const endOf = (found: RegExpExecArray): number => found.index + found[0].length;

/** The texts of the tails around their values. */
const TAIL_PIECES = Object.fromEntries(Object.entries(TAILS).map(([tail, text]) => [tail, text.split(/\{\d\}/)])) as unknown as Readonly<Record<Tail, readonly [string, ...string[]]>>;

/** What stands behind the sentence, from this place to the end of the line; null: something else does. */
function endsAt(line: string, from: number, tails: readonly Tail[]): Ends | null {
    const ends: { tail: Tail; values: string[] }[] = [];
    let at = from;
    for (const tail of tails) {
        const [start, ...after] = TAIL_PIECES[tail];
        if (!line.startsWith(start, at)) continue;
        const begin = at + start.length;
        let values: string[];
        if (after.length === 0) [values, at] = [[], begin];
        else if (tail === 'qty') {
            const count = /^\d{1,10}/.exec(line.slice(begin, begin + 10));
            if (count === null) return null;
            [values, at] = [[count[0]], begin + count[0].length];
        } else {
            // The others are the last one, and their value is a text of any kind
            const [between, end] = tail === 'role' ? [after[0]!, after[1]!] : [null, after[0]!];
            const stop = line.length - end.length;
            if (!line.endsWith(end) || stop < begin) return null;
            if (between === null) values = [line.slice(begin, stop)];
            else {
                const middle = line.indexOf(between, begin);
                if (middle < 0 || line.lastIndexOf(between) !== middle) return null;
                values = [line.slice(begin, middle), line.slice(middle + between.length)];
            }
            at = line.length;
        }
        ends.push({ tail, values });
    }
    return at === line.length ? ends : null;
}

const TWO_WAYS = 'two ways';
/** The values of the line when it is this sentence; null: it is another one. */
function readAs(sentence: Shape, line: string): Reading | typeof TWO_WAYS | null {
    const { first, middle, last, tails } = sentence, start = first.exec(line);
    if (start === null) return null;
    if (last === null) {
        const end = start[0].length, ends = endsAt(line, end, tails);
        return ends === null ? null : { sentence, values: start.slice(1), spans: [], end, ends };
    }
    const found = [start];
    for (const part of middle) {
        const next = find(part, line, endOf(found.at(-1)!));
        if (next === null) return null;
        found.push(next);
    }
    // The last part is where only the tails are left behind it
    let ends: Ends | null = null, end = -1;
    for (let at = line.indexOf(last, endOf(found.at(-1)!)); at >= 0; at = line.indexOf(last, at + 1)) {
        const behind = endsAt(line, at + last.length, tails);
        if (behind === null) continue;
        if (ends !== null) return TWO_WAYS;
        [ends, end] = [behind, at];
    }
    if (ends === null) return null;
    /** Where the value behind a part ends */
    const stop = (i: number): number => found[i + 1]?.index ?? end;
    for (const [i, part] of middle.entries()) {
        const again = find(part, line, found[i + 1]!.index + 1);
        if (again !== null && endOf(again) <= stop(i + 1)) return TWO_WAYS;
    }
    const spans = found.map((part, i): Span => [endOf(part), stop(i)]);
    return { sentence, values: found.flatMap((part, i) => [...part.slice(1), line.slice(...spans[i]!)]), spans, end: end + last.length, ends };
}

/** Whether one says the same as the other or more: each of its values is one of the other or a part of it. */
const refines = (one: Reading, other: Reading): boolean =>
    one.end === other.end && one.spans.every(([from, to]) => other.spans.some((of) => of[0] <= from && to <= of[1]));

const NOTE = ': ', JOB = ' (job ';
/**
 * Where the note of a use or a refill begins, which is free text: behind the last name, or behind the job number. null: it could
 * begin at more than one place, as a name and a note can have quotes in them. How far a job number goes makes no difference to what is shown.
 */
function noteAt(action: string, line: string): number | null {
    if (action !== 'Consume' && action !== 'Restock') return line.length;
    const lastBracket = action === 'Restock' ? -1 : line.endsWith(')') ? line.length - 1 : line.lastIndexOf(`)${NOTE}`);
    let name = -1;
    for (let at = line.indexOf("'", line.indexOf("'") + 1); at >= 0; at = line.indexOf("'", at + 1)) {
        const behind = at + 1;
        if (behind !== line.length && !line.startsWith(NOTE, behind) && !(line.startsWith(JOB, behind) && behind + JOB.length <= lastBracket)) continue;
        if (name >= 0) return null;
        name = behind;
    }
    if (name < 0 || !line.startsWith(JOB, name)) return name < 0 ? null : name;
    const bracket = line.indexOf(`)${NOTE}`, name);
    return bracket < 0 ? line.length : bracket + 1;
}

function read(action: string, details: string): Reading & { readonly note: string } | null {
    const at = noteAt(action, details);
    if (at === null) return null;
    const line = details.slice(0, at), found: Reading[] = [];
    for (const shape of SHAPES.get(action) ?? []) {
        const reading = readAs(shape, line);
        if (reading === TWO_WAYS) return null;
        if (reading !== null) found.push(reading);
    }
    const best = found.find((one) => found.every((other) => refines(one, other)));
    return best === undefined ? null : { ...best, note: details.slice(at) };
}

const IN_CHECK = 'In check: ';
/** Who has something can be a check place, or a prepared order (stock/check-places.ts storedHolder, storedOrder). */
function shownValue(t: Translate, value: string): string {
    if (value.startsWith(IN_CHECK)) return t('In check: {0}', value.slice(IN_CHECK.length));
    const order = orderNumber(value);
    return order === null ? value : t('Prepared order {0}', order);
}

/** The details of an entry of the log in the language of t; null stays null. */
export function shownDetails(t: Translate, action: string, details: string): string;
export function shownDetails(t: Translate, action: string, details: string | null): string | null;
export function shownDetails(t: Translate, action: string, details: string | null): string | null {
    const found = details === null ? null : read(action, details);
    if (found === null) return details;
    const { sentence, values, ends, note } = found;
    return t(sentence.text, ...values.map((value) => shownValue(t, value)))
        // The roles are the only values of a tail that have a translation
        + ends.map(({ tail, values: of }) => t(TAILS[tail], ...(tail === 'role' ? of.map((role) => t(role)) : of))).join('') + note;
}

let others: readonly Translate[] = [];
/** The languages besides English in which the full-text search finds an entry too: told once at the start, before the first write (start-parts.ts). */
export function searchLogIn(texts: Texts): void {
    others = LANGUAGES.filter((code) => code !== DEFAULT_LANGUAGE).map((code) => texts.translator(code));
}
/** The details of an entry in these languages; none where they are what is stored. */
export const inOthers = (action: string, details: string): string[] => others.map((t) => shownDetails(t, action, details)).filter((text) => text !== details);
