// The masks of the Reports pages in a page fingerprint (#65 step 9, used by lib/fingerprint.mjs): what a report counts
// from or to the day of the run, and one for the expiry column of the inventory list. Each is an option of the
// `fingerprint` of a case; cases.test.mjs keeps them on the cases they are made for.
//   maskDays   true: a table cell's text that is nothing but a date as the pages write it, "Dec 18", "Dec 18, 2026",
//              "18. Dez." or "18. Dez. 2026", becomes <day> (the expiry and maintenance dates of rows that are
//              set relative to the day of the run)
//   relative   a list of names of RELATIVE: the digits that grow with the clock become <n>, the words around them stay
//     jobs-duration  the duration of a line still out in the jobs report ("354d 3h so far")
//     jobs-total     the total time out of an item there ("1 checkout, 354d 3h in total"); the number of checkouts stays
//     days-out       the days out in the checkout report above 30: those of the seed's checkouts
//   keepYear   a year: a date with a month name and exactly this year keeps its day and month, the year is written as
//              <year>, so that mask.mjs leaves it alone. It runs first, and such a date is no date to maskDays. Only for
//              the case that shows the twelve month names in both languages, and for the inventory list, whose rows have
//              one fixed date far ahead.
//   relativeExpiry  the inventory list (#65 step 10h): the day in the badge of an item that expires soon ("Exp Jan 21",
//              "Ablauf 21. Jan.") becomes <day>, and so does a sort value of a cell (data-sort="20270121") within
//              NEAR_DAYS days of now; the values of dates further away stay
import { MONTHS_DE, MONTHS_EN } from './mask.mjs';

const EN = `(?:${MONTHS_EN})\\.? \\d{1,2}`, DE = `\\d{1,2}\\. (?:${MONTHS_DE})\\.?`;
const WHOLE_DAY = new RegExp(`^(?:${EN}(?:, \\d{4})?|${DE}(?: \\d{4})?)$`);
const EXPIRES = new RegExp(`^(Exp |Ablauf )(?:${EN}|${DE})$`);
const NEAR_DAYS = 60;
const digits = s => s.replace(/\d+/g, '<n>');
const at = (stack, name) => stack.findLast(e => e.name === name);
const inTable = (stack, id) => stack.some(e => e.name === 'tbody' && e.attrs.some(([n, v]) => n === 'id' && v === id));

// name -> (text, stack) => the masked text, or null for a text it is not about. stack: the open tags around the text,
// the innermost last, a <td> with its place in the row (cell, from 1).
export const RELATIVE = {
    'jobs-duration': (text, stack) => (at(stack, 'td') && /^(?:\d.* so far|bisher \d.*)$/.test(text) ? digits(text) : null),
    'jobs-total': text => {
        const [, count, total] = text.match(/^(\d+ checkouts?, )(\d.* in total)$/) ?? text.match(/^(\d+ Ausleihen?, )(insgesamt \d.*)$/) ?? [];
        return count === undefined ? null : count + digits(total);
    },
    'days-out': (text, stack) => (stack.at(-1)?.cell === 8 && inTable(stack, 'rco-tbody') && /^\d+$/.test(text) && Number(text) > 30
        ? '<n>' : null),
};

// maskReport(text, options, stack): the text of a page (white space collapsed) with the masks of options, before
// mask.mjs masks it.
export function maskReport(text, { maskDays, relative = [], keepYear, relativeExpiry } = {}, stack = []) {
    let s = text;
    if (keepYear)
        s = s.replace(new RegExp(`(?<![\\p{L}\\d])(${EN}, |${DE} )${keepYear}(?!\\d)`, 'gu'), (_, day) => `${day}<${keepYear}>`);
    if (relativeExpiry && at(stack, 'td')) s = s.replace(EXPIRES, '$1<day>');
    if (maskDays && at(stack, 'td') && WHOLE_DAY.test(s)) return '<day>';
    for (const name of relative) {
        if (!Object.hasOwn(RELATIVE, name)) throw new Error(`relative: no mask ${name} (lib/report-masks.mjs)`);
        s = RELATIVE[name](s, stack) ?? s;
    }
    return s;
}

// maskSortDay(value, now): the sort value of a cell with relativeExpiry, <day> for a day near now (see above).
export function maskSortDay(value, now = Date.now()) {
    const [, y, m, d] = value.match(/^(\d{4})(\d\d)(\d\d)$/) ?? [];
    return y !== undefined && Math.abs(Date.UTC(y, m - 1, d) - now) <= NEAR_DAYS * 86_400_000 ? '<day>' : value;
}
