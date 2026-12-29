// What a mail says of software and licences that end or need a check (#459), a line for each row of stock/software-due.ts, named as on the pages.
// Neither the key of a licence nor the notes are in those rows, so nothing here can name them.
import { labelOf } from '../stock/software-label.ts';
import type { SoftwareDue } from '../stock/software-due.ts';
import { namesOf } from '../stock/software-read.ts';
import { shownName } from './mail-lines.ts';
import { shownDate, type MailTexts } from './mail-text.ts';

/** Which row it is, for as long as the entry has a reason. */
export const keyOf = (row: SoftwareDue): string => `${row.id} ${row.why}`;
export const stageOf = (row: SoftwareDue): 'soon' | 'past' | 'due' => (row.why === 'check' ? 'due' : row.isPast ? 'past' : 'soon');
/** What is said of it. A check that is missed is told once, so its stage is not part of it. */
export const valueOf = (row: SoftwareDue): string => (row.why === 'check' ? row.date : `${row.date} ${stageOf(row)}`);

export function softwareLines(p: MailTexts, due: readonly SoftwareDue[]): string[] {
    const { t, tn, lang } = p, names = namesOf(p, due);
    return due.map((row) => {
        const name = shownName(names.get(row.id) ?? labelOf(row.name, row.version)), day = shownDate(lang, row.date);
        const what = row.why === 'check' ? t('{0}: check due on {1}', name, day) : row.isPast ? t('{0} expired on {1}', name, day) : t('{0} expires on {1}', name, day);
        return `${what} · ${row.seats === null ? tn(row.devices, 'on {0} device', 'on {0} devices') : t('{0} of {1} seats free', Math.max(0, row.seats - row.devices), row.seats)}`;
    });
}
