// The mails about events and the summary (#13) in one language: subject, HTML and text part. The HTML is built as the
// reset mail's (signin/reset-mail.ts): every value encoded (lib/net-html.ts), no pictures. The text part is made from the
// same lines, not from the HTML.
import { htmlEncodeNet } from '../lib/net-html.ts';
import type { PageTexts } from '../pages/texts.ts';
import type { Message } from './adapters/mail/index.ts';
import { cutText, oneLine, shownName } from './mail-lines.ts';
import type { DatedItem, SummaryData } from './mail-summary.ts';
import { softwareLines } from './software-lines.ts';

/** At most this many lines in a mail about events, and rows in each part of the summary; the rest is counted. */
export const MAX_LINES = 200;
export const MAX_ROWS = 100;
const MAX_SUBJECT = 120;

/** A mail without its recipient. */
export type Rendered = Omit<Message, 'to'>;
export type MailTexts = Pick<PageTexts, 'lang' | 't' | 'tn'>;

/** The end of a mail to a user; an extra address has none (null). */
export interface Footer {
    /** The link to the personal switches, null without a public base URL. */
    readonly link: string | null;
}

export const accountLink = (base: string): string => `${base.trim().replace(/\/+$/, '')}/Account`;

interface Part {
    readonly heading: string | null;
    readonly lines: readonly string[];
}

function mail(p: MailTexts, subject: string, parts: readonly Part[], footer: Footer | null): Rendered {
    const note = footer === null ? null : p.t('My Account sets which of these mails arrive.');
    const html = parts.map((part) => `${part.heading === null ? '' : `
  <h2 style="font-weight:600;font-size:18px;">${htmlEncodeNet(part.heading)}</h2>`}${part.lines.map((line) => `
  <p style="margin:4px 0;">${htmlEncodeNet(line)}</p>`).join('')}`).join('');
    const link = footer?.link ?? null;
    const last = note === null ? '' : `
  <p style="margin-top:24px;color:#666;">${link === null ? htmlEncodeNet(note)
        : `<a href="${htmlEncodeNet(link)}" style="color:#666;">${htmlEncodeNet(note)}</a>`}</p>`;
    const text = parts.map((part) => [...(part.heading === null ? [] : [part.heading]), ...part.lines].join('\n'));
    if (note !== null) text.push(link === null ? note : `${note}\n${link}`);
    return {
        subject: cutText(oneLine(subject), MAX_SUBJECT),
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:auto;color:#111;">${html}${last}
</div>`,
        text: text.join('\n\n'),
    };
}

/** The first `max` lines, and a last one that counts the others. */
function cut(p: MailTexts, lines: readonly string[], max: number): string[] {
    const kept = lines.slice(0, max);
    return lines.length > max ? [...kept, p.t('... and {0} more', lines.length - max)] : kept;
}

/** about: a subject of its own, else the only line or their number. */
export function eventsMail(p: MailTexts, lines: readonly string[], footer: Footer | null, about?: string): Rendered {
    const subject = about !== undefined ? about : lines.length === 1 ? lines[0]! : p.tn(lines.length, '{0} inventory message', '{0} inventory messages');
    return mail(p, subject, [{ heading: null, lines: cut(p, lines, MAX_LINES) }], footer);
}

/** A stored date (yyyy-MM-dd) as the pages show it: "Dec 24, 2026", "24. Dez. 2026". */
export const shownDate = (lang: string, date: string): string =>
    new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** The summary, or null when there is nothing to report. */
export function summaryMail(p: MailTexts, data: SummaryData, footer: Footer | null): Rendered | null {
    const dated = (items: readonly DatedItem[]): string[] => items.map((i) => `${shownName(i.name)}: ${shownDate(p.lang, i.date)}`);
    const parts = [
        { heading: p.t('Low stock'), lines: data.low.map((i) => p.t('{0} ({1} left, minimum {2})', shownName(i.name), i.available, i.minimum)) },
        { heading: p.t('Maintenance due'), lines: dated(data.maintenance) },
        { heading: p.t('Expired'), lines: dated(data.expired) },
        { heading: p.t('Expires within 30 days'), lines: dated(data.expiring) },
        { heading: p.t('Software and licences'), lines: softwareLines(p, data.software) },
    ].filter((part) => part.lines.length > 0).map((part) => ({ ...part, lines: cut(p, part.lines, MAX_ROWS) }));
    return parts.length === 0 ? null : mail(p, p.t('Inventory summary'), parts, footer);
}
