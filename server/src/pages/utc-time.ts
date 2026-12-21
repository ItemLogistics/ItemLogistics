// A time of the database for the browser to show in the display zone (#65 step 8), as the .NET tag helper
// <utc-time value fmt empty> writes it (UtcTimeTagHelper): <time class="js-dt" datetime="yyyy-MM-ddTHH:mm:ss.fffZ"
// data-fmt="...">, the milliseconds cut, not rounded, and as its text the time in UTC in a fixed English form, which
// site.js replaces on load.
import { apiDate } from '../lib/answers.ts';
import { html, type Html } from './html.ts';

export type TimeFormat = 'date' | 'datetime' | 'datetime-short';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The fallback text: MMM d, yyyy; MMM d, yyyy h:mm tt; MMM d, h:mm tt (invariant culture). */
export function utcText(iso: string, fmt: TimeFormat): string {
    const m = iso.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/);
    if (m === null) throw new RangeError(`not a time: ${iso}`);
    const [year, month, day, hour, minute] = [m[1]!, Number(m[2]), Number(m[3]), Number(m[4]), m[5]!];
    const date = `${MONTHS[month - 1]} ${day}`;
    const time = `${hour % 12 === 0 ? 12 : hour % 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
    if (fmt === 'datetime') return `${date}, ${year} ${time}`;
    if (fmt === 'datetime-short') return `${date}, ${time}`;
    return `${date}, ${year}`;
}

export interface UtcTimeOptions {
    /** The text without a time (the tag helper's empty, "—" by default). */
    readonly empty?: string;
    /** A class the page sets beside js-dt. */
    readonly className?: string;
}

/** value: a DateTime column as stored (EF's text), null for none. */
export function utcTime(value: string | null | undefined, fmt: TimeFormat = 'date', options: UtcTimeOptions = {}): Html {
    const iso = apiDate(value);
    if (iso === null) return options.className === undefined
        ? html`<time>${options.empty ?? '—'}</time>`
        : html`<time class="${options.className}">${options.empty ?? '—'}</time>`;
    const cls = options.className === undefined || options.className === '' ? 'js-dt' : `${options.className} js-dt`;
    return html`<time datetime="${iso}" data-fmt="${fmt}" class="${cls}">${utcText(iso, fmt)}</time>`;
}
