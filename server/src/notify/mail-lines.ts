// The lines of a mail about events (#13) from the rows of Notifications, and which items were already reported as low on
// stock (NodeState mail.low-stock). Pure functions: the plan (mail-plan.ts) reads and writes the rows.
//
// One line per booking, in the order of the rows; a list of bookings (batch) gives one per entry. A booking without a
// quantity (written by an older release) counts as 1.
import { BadRow } from './render.ts';
import type { MailEvent } from './mail-options.ts';
import type { Translate } from '../modules/texts/catalog.ts';

export interface MailRow {
    readonly Id: number;
    readonly Kind: string;
    readonly Name: string;
    /** null: too large, or of a kind the plan does not read. */
    readonly Payload: string | null;
    /** null: no usable number. */
    readonly CreatedAt: number | null;
}

export interface Line {
    readonly event: MailEvent;
    readonly text: string;
    /** The item a lowstock line reports. */
    readonly item: number | null;
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRow('not an object');
    return value as Fields;
}

function payloadOf(row: MailRow): Fields {
    if (row.Payload === null) throw new BadRow('payload too large');
    try {
        return fields(JSON.parse(row.Payload));
    } catch (error) {
        throw error instanceof BadRow ? error : new BadRow('payload is not JSON');
    }
}

// A line break or another control character in a name would look like a line of its own
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();

/** At most max characters: a longer text ends with "…", never with half a letter. */
export function cutText(text: string, max: number): string {
    if (text.length <= max) return text;
    let out = '';
    for (const letter of text) {
        if (out.length + letter.length >= max) break;
        out += letter;
    }
    return `${out}…`;
}

/** The longest name the pages take; nothing holds a name of the database or of a payload to it. */
const MAX_NAME = 200;
/** A name as a mail shows it. Its length is limited, as every line is stored twice for each recipient. */
export const shownName = (text: string): string => cutText(oneLine(text), MAX_NAME);

function word(from: Fields, name: string): string {
    const value = from[name];
    if (value === null) return '';
    if (typeof value !== 'string') throw new BadRow(`${name} is not a string`);
    return shownName(value);
}

function whole(from: Fields, name: string): number {
    const value = from[name];
    if (!Number.isSafeInteger(value)) throw new BadRow(`${name} is not an integer`);
    return value as number;
}

const quantity = (from: Fields): number => (from['quantity'] === undefined ? 1 : whole(from, 'quantity'));

/** The lines of one notice, whatever is switched on. Throws BadRow for a row that cannot be read. */
export function noticeLines(row: MailRow, t: Translate): Line[] {
    const p = payloadOf(row);
    const line = (event: MailEvent, text: string, item: number | null = null): Line => ({ event, text, item });
    // The check place of a return (#9), and the machine of a part (#11); a row without them has no such members
    const checkOf = (from: Fields): string | null => (from['check'] === undefined ? null : word(from, 'check'));
    const machineOf = (from: Fields): string | null => (from['machine'] === undefined ? null : word(from, 'machine'));
    const out = (who: string, n: number, item: string, from: Fields): Line => {
        const machine = machineOf(from);
        return line('checkout', machine === null ? t('{0} checked out {1}x {2}', who, n, item) : t('{0} installed {1}x {2} in {3}', who, n, item, machine));
    };
    const back = (who: string, n: number, item: string, from: Fields): Line => {
        const check = checkOf(from), machine = machineOf(from);
        if (machine !== null) return line('checkin', check === null ? t('{0} took {1}x {2} out of {3}', who, n, item, machine)
            : t('{0} took {1}x {2} out of {3} (in check: {4})', who, n, item, machine, check));
        return line('checkin', check === null ? t('{0} returned {1}x {2}', who, n, item) : t('{0} returned {1}x {2} (in check: {3})', who, n, item, check));
    };
    switch (row.Name) {
        case 'checkout':
            return [out(word(p, 'by'), quantity(p), word(p, 'item'), p)];
        case 'checkin':
            return [back(word(p, 'by'), quantity(p), word(p, 'item'), p)];
        case 'batch': {
            if (!Array.isArray(p['pushes'])) throw new BadRow('pushes is not a list');
            return p['pushes'].map((value) => {
                const push = fields(value);
                if (typeof push['out'] !== 'boolean') throw new BadRow('out is not a boolean');
                const [who, n, item] = [word(push, 'who'), quantity(push), word(push, 'item')];
                return push['out'] ? out(who, n, item, push) : back(who, n, item, push);
            });
        }
        case 'lost': {
            const machine = machineOf(p);
            if (machine !== null) return [line('lost', t('{1}x {2} marked as lost, last installed in {0}', machine, quantity(p), word(p, 'item')))];
            return [line('lost', t('{1}x {2} marked as lost, last with {0}', checkOf(p) === null ? word(p, 'by') : t('In check: {0}', checkOf(p)!), quantity(p), word(p, 'item')))];
        }
        case 'lowstock':
            return [line('lowstock', t('Low stock: {0} ({1} left, minimum {2})', word(p, 'item'), whole(p, 'available'), whole(p, 'minimum')), whole(p, 'itemId'))];
        case 'login':
            return [line('login', t('{0} signed in', word(p, 'user')))];
        case 'software':
            return []; // its mails are planned with it (due-plan.ts)
        default:
            throw new BadRow('unknown notice');
    }
}

/** The items reported as low: item id -> Notifications.Id of the mail that reported it, 0 once one was sent. */
export type Reported = Map<number, number>;

/** The stored list; a value or an entry this release does not write counts as none. */
export function readReported(stored: string | undefined): Reported {
    try {
        const value: unknown = JSON.parse(stored ?? '{}');
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return new Map();
        return new Map(Object.entries(value).map(([id, mail]): [number, unknown] => [Number(id), mail])
            .filter((e): e is [number, number] => Number.isSafeInteger(e[0]) && Number.isSafeInteger(e[1]) && (e[1] as number) >= 0));
    } catch {
        return new Map();
    }
}

export const reportedText = (reported: Reported): string => JSON.stringify(Object.fromEntries(reported));

/** What became of the mails of one plan that report low stock. */
export interface MailStates {
    readonly rows: number;
    readonly sent: number;
    readonly open: number;
}

/**
 * Rules 1 and 2, before the rows are read: an item that is no longer low goes; one whose mail was sent stays (0), also
 * when its rows are gone (retention); one whose mail is still open stays as it is; one whose mails all failed or were
 * dropped goes, as nobody was told.
 */
export function settle(reported: Reported, stillLow: (item: number) => boolean, states: (notification: number) => MailStates): Reported {
    const known = new Map<number, MailStates>();
    const out: Reported = new Map();
    for (const [item, mail] of reported) {
        if (!stillLow(item)) continue;
        if (mail !== 0 && !known.has(mail)) known.set(mail, states(mail));
        const s = known.get(mail);
        if (s === undefined || s.rows === 0 || s.sent > 0) out.set(item, 0);
        else if (s.open > 0) out.set(item, mail);
    }
    return out;
}

/** The item an event leaves with this stock (item.restocked, item.updated); null without both numbers. */
function stockOf(row: MailRow): { item: number; quantity: number } | null {
    if (row.Name !== 'item.restocked' && row.Name !== 'item.updated') return null;
    try {
        const item = fields(payloadOf(row)['item']);
        return { item: whole(item, 'id'), quantity: whole(item, 'quantity') };
    } catch {
        return null;
    }
}

export interface Walk {
    /** The events that are on; null when no mail is planned (the list of low items is kept all the same). */
    readonly on: ReadonlySet<MailEvent> | null;
    /** Notices older than this give no line. */
    readonly notBefore: number;
    /** The item's minimum now; null when it is gone. */
    readonly minimum: (item: number) => number | null;
    readonly t: Translate;
}

/**
 * Rule 3, in the order of the rows: an item whose stock rose above its minimum goes from the list (in place), so the
 * next lowstock notice reports it again, also within the same rows. A lowstock notice of an item in the list, or
 * already in the lines, gives no line. low: the line that reports an item, for the items not back above their minimum
 * after it; the plan adds those that are still low to the list. bad: the notices that cannot be read.
 */
export function walk(rows: readonly MailRow[], reported: Reported, options: Walk): { lines: Line[]; low: Map<number, Line>; bad: number[] } {
    const low = new Map<number, Line>();
    const told = (item: number): boolean => reported.has(item) || low.has(item);
    const lines: Line[] = [];
    const bad: number[] = [];
    for (const row of rows) {
        if (row.Kind === 'event') {
            const stock = reported.size + low.size > 0 ? stockOf(row) : null;
            if (stock === null || !told(stock.item)) continue;
            const minimum = options.minimum(stock.item);
            if (minimum !== null && stock.quantity <= minimum) continue;
            low.delete(stock.item);
            reported.delete(stock.item);
        } else if (row.Kind === 'notice' && options.on !== null) {
            try {
                if (row.CreatedAt === null) throw new BadRow('CreatedAt is no integer');
                if (row.CreatedAt < options.notBefore) continue;
                for (const line of noticeLines(row, options.t)) {
                    if (!options.on.has(line.event) || (line.item !== null && told(line.item))) continue;
                    if (line.item !== null) low.set(line.item, line);
                    lines.push(line);
                }
            } catch (error) {
                if (!(error instanceof BadRow)) throw error;
                bad.push(row.Id);
            }
        }
    }
    return { lines, low, bad };
}
