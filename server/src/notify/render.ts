// What a notification becomes (#65 step 6), in English byte for byte as the .NET senders made it until step 6c removed them: the
// ntfy pushes (NtfyService.cs, BatchPush.cs), in the language of the setting ntfy.language, and the webhook body, which has no language (WebhookService.cs: {event,
// timestamp, data} through System.Text.Json without options); the C# is in the history before 6c. Pure functions; the payloads are the JSON the producers wrote
// (db/notify-queue.ts, the 'notice' and 'event' rows of Notifications).
import { jsonString } from '../lib/dotnet-json.ts';
import { format } from '../lib/texts.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { isBlank, trimNet } from '../signin/rules.ts';

/** string.IsNullOrWhiteSpace and string.Trim() (signin/rules.ts), for the adapters and settings. */
export { isBlank, trimNet };

/** A push as ntfy gets it: the body, and the headers Title, Tags and Priority. */
export interface Push {
    readonly title: string;
    readonly body: string;
    readonly tags: string;
    readonly priority: string;
}

/** The switches ntfy.notify.* that are "true"; that of software and licences (#459) counts as on until it is switched off. */
export interface NoticeSwitches {
    readonly checkout: boolean;
    readonly checkin: boolean;
    readonly lost: boolean;
    readonly lowstock: boolean;
    readonly login: boolean;
    readonly software: boolean;
}

/** A row that cannot be rendered: unknown name, wrong shape. It gets no delivery and one log line with its id. */
export class BadRow extends Error {}

/** As WebhookEndpoint.Subscribes did (before 6c): "all" (any case, not trimmed) is everything, else one entry of the comma list. */
export function subscribes(events: string, name: string): boolean {
    const same = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();
    return same(events, 'all') || events.split(',').map(trimNet).filter((e) => e !== '').some((e) => same(e, name));
}

/**
 * The text of a DateTime as System.Text.Json writes a UTC one: yyyy-MM-ddTHH:mm:ss, the fraction of the second with
 * its trailing zeros cut (none when it is 0), Z. `ticks` are the 100 ns steps within the millisecond (0 to 9999),
 * which a time in ms does not have.
 */
export function stjTimestamp(ms: number, ticks = 0): string {
    const iso = new Date(ms).toISOString();
    const fraction = `${iso.slice(20, 23)}${String(ticks).padStart(4, '0')}`.replace(/0+$/, '');
    return `${iso.slice(0, 19)}${fraction === '' ? '' : `.${fraction}`}Z`;
}

/** The webhook body: the event name, the time of the change, and the producer's payload text as it was written. */
export const envelope = (name: string, createdAt: number, payloadText: string): string =>
    `{"event":${jsonString(name, 'default')},"timestamp":"${stjTimestamp(createdAt)}","data":${payloadText}}`;

/** The body of the webhook test (WebhookService.SendTestAsync before 6c). */
export const TEST_DATA = '{"message":"Test delivery from ItemLogistics."}';
/** The pushes without another language. */
const ENGLISH: Translate = (text, ...values) => format(text, ...values);
/** The ntfy test push (NtfyService.SendTestAsync before 6c). */
export const testPush = (t: Translate): Push => ({ title: t('Test Notification'), body: t('This is a test notification from ItemLogistics.'), tags: 'bell', priority: 'default' });
export const TEST_PUSH: Push = testPush(ENGLISH);

// A C# string in an interpolation: null is ''. Anything else is not what a producer writes.
function text(record: Record<string, unknown>, name: string): string {
    const value = record[name];
    if (value === null) return '';
    if (typeof value !== 'string') throw new BadRow(`${name} is not a string`);
    return value;
}

function count(record: Record<string, unknown>, name: string): number {
    const value = record[name];
    if (!Number.isSafeInteger(value)) throw new BadRow(`${name} is not an integer`);
    return value as number;
}

function object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRow('not an object');
    return value as Record<string, unknown>;
}

/** The check place of a return, and the machine of a part; a row without them has no such members. */
const more = (record: Record<string, unknown>): { check?: string; machine?: string } => ({
    ...(record['check'] === undefined ? {} : { check: text(record, 'check') }), ...(record['machine'] === undefined ? {} : { machine: text(record, 'machine') }),
});

/** One booking of a list (ItemPush): out = checked out, else returned. */
export interface ItemPush {
    readonly out: boolean;
    readonly item: string;
    readonly who: string;
    readonly quantity: number;
    /** The check place it came back to (#9), if any. */
    readonly check?: string;
    /** The machine a part was installed in, or taken out of (#11), if any. */
    readonly machine?: string;
}

/** What happened, as a line; item as it is named there. */
function line({ out, who, check, machine }: Omit<ItemPush, 'quantity'>, item: string, t: Translate): string {
    if (out) return machine === undefined ? t('{0} checked out {1}', who, item) : t('{0} installed {1} in {2}', who, item, machine);
    if (machine === undefined) return check === undefined ? t('{0} returned {1}', who, item) : t('{0} returned {1} (in check: {2})', who, item, check);
    return check === undefined ? t('{0} took {1} out of {2}', who, item, machine) : t('{0} took {1} out of {2} (in check: {3})', who, item, machine, check);
}
/** The push about one booking. */
const single = (push: Omit<ItemPush, 'quantity'>, t: Translate): Push => {
    const part = push.machine !== undefined, body = line(push, push.item, t);
    return push.out ? { title: part ? t('Item Installed') : t('Item Checked Out'), body, tags: 'arrow_up', priority: 'default' }
        : { title: part ? t('Item Taken Out') : t('Item Returned'), body, tags: 'white_check_mark', priority: 'low' };
};

/** BatchPush.MaxBytes (before 6c): a little room below ntfy's 4096, above which a message arrives as a file. */
export const BATCH_MAX_BYTES = 4000;
const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

/** BatchPush.Title (before 6c): the pieces counted, and the tags for out, back or both. A list that is only about parts of machines says so. */
export function batchTitle(pushes: readonly ItemPush[], t: Translate = ENGLISH): { title: string; tags: string } {
    const pieces = pushes.reduce((sum, p) => sum + p.quantity, 0);
    const outs = pushes.filter((p) => p.out).length;
    const parts = pushes.every((p) => p.machine !== undefined);
    if (outs === pushes.length) return { title: parts ? t('{0} Parts Installed', pieces) : t('{0} Items Checked Out', pieces), tags: 'arrow_up' };
    if (outs === 0) return { title: parts ? t('{0} Parts Taken Out', pieces) : t('{0} Items Returned', pieces), tags: 'white_check_mark' };
    return { title: parts ? t('{0} Parts Installed or Taken Out', pieces) : t('{0} Items Checked Out or Returned', pieces), tags: 'arrows_counterclockwise' };
}

/** BatchPush.Body (before 6c): one line per kind, item, person and machine in the order first seen, cut below maxBytes with "…and N more". */
export function batchBody(pushes: readonly ItemPush[], maxBytes = BATCH_MAX_BYTES, t: Translate = ENGLISH): string {
    const groups = new Map<string, { -readonly [K in keyof ItemPush]: ItemPush[K] }>();
    for (const p of pushes) {
        const key = JSON.stringify([p.out, p.item, p.who, p.check, p.machine]);
        const group = groups.get(key);
        if (group) group.quantity += p.quantity;
        else groups.set(key, { ...p });
    }
    const lines = [...groups.values()].map((g) => line(g, `${g.quantity}x ${g.item}`, t));
    return fitted(lines, lines.length, maxBytes, t);
}

/** As many lines as fit into maxBytes, with "…and N more" for the rest of `count`; lines may be only the first of them. */
function fitted(lines: readonly string[], count: number, maxBytes: number, t: Translate): string {
    const rest = (n: number): string => t('…and {0} more', n);
    let body = '';
    for (let i = 0; i < lines.length; i++) {
        const after = count - i - 1;
        // The last line may use the room the note about the rest would need
        const room = maxBytes - bytes(body) - (after > 0 ? bytes(rest(after + 1)) + 1 : 0);
        const next = (i > 0 ? '\n' : '') + lines[i];
        if (bytes(next) > room) return body + (i > 0 ? '\n' : '') + rest(count - i);
        body += next;
    }
    return count > lines.length ? `${body}\n${rest(count - lines.length)}` : body;
}

function batch(record: Record<string, unknown>, on: NoticeSwitches, t: Translate): Push | null {
    const list = record['pushes'];
    if (!Array.isArray(list)) throw new BadRow('pushes is not a list');
    const pushes: ItemPush[] = list.map((value) => {
        const p = object(value);
        if (typeof p['out'] !== 'boolean') throw new BadRow('out is not a boolean');
        return { out: p['out'], item: text(p, 'item'), who: text(p, 'who'), quantity: count(p, 'quantity'), ...more(p) };
    });
    const wanted = pushes.filter((p) => (p.out ? on.checkout : on.checkin));
    if (wanted.length === 0) return null;
    if (wanted.length === 1) return single(wanted[0]!, t);
    const { title, tags } = batchTitle(wanted, t);
    return { title, body: batchBody(wanted, BATCH_MAX_BYTES, t), tags, priority: wanted.some((p) => p.out) ? 'default' : 'low' };
}

/** The names of the notices; anything else is a bad row. */
export const NOTICES = ['checkout', 'checkin', 'batch', 'lost', 'lowstock', 'login', 'software'] as const;

/**
 * The push of a notice, or null when its switch is off (a list: when none of its kinds is on); in English without t. Throws BadRow for an
 * unknown name or a payload of the wrong shape.
 */
export function noticePush(name: string, payload: unknown, on: NoticeSwitches, t: Translate = ENGLISH): Push | null {
    const p = object(payload);
    switch (name) {
        case 'checkout': {
            if (!on.checkout) return null;
            const client = p['client'] ?? null;
            if (client !== null && typeof client !== 'string') throw new BadRow('client is not a string');
            const by = text(p, 'by');
            return single({ out: true, item: text(p, 'item'), who: client === null ? by : `${by} (${client})`, ...more(p) }, t);
        }
        case 'checkin':
            return on.checkin ? single({ out: false, item: text(p, 'item'), who: text(p, 'by'), ...more(p) }, t) : null;
        case 'batch':
            return batch(p, on, t);
        case 'lost': {
            const { machine, check } = more(p), item = text(p, 'item'), by = text(p, 'by');
            const body = machine !== undefined ? t('{0} (last installed in {1}) marked as lost', item, machine)
                : check !== undefined ? t('{0} (last with In check: {1}) marked as lost', item, check) : t('{0} (last with {1}) marked as lost', item, by);
            return on.lost ? { title: t('Item Marked Lost'), body, tags: 'x', priority: 'high' } : null;
        }
        case 'lowstock': {
            const body = t('{0} is low: {1} available (min {2})', text(p, 'item'), count(p, 'available'), count(p, 'minimum'));
            return on.lowstock ? { title: t('Low Stock Alert'), body, tags: 'warning', priority: 'high' } : null;
        }
        case 'login':
            return on.login ? { title: t('User Login'), body: t('{0} logged in', text(p, 'user')), tags: 'key', priority: 'low' } : null;
        // The lines are made when it is planned (due-plan.ts), at most the first 200 of count
        case 'software': {
            const lines = p['lines'], total = count(p, 'count');
            if (!Array.isArray(lines) || !lines.every((each) => typeof each === 'string')) throw new BadRow('lines is no list of texts');
            return on.software ? { title: t('Software or licence due'), body: fitted(lines, total, BATCH_MAX_BYTES, t), tags: 'calendar', priority: 'default' } : null;
        }
        default:
            throw new BadRow('unknown notice');
    }
}
