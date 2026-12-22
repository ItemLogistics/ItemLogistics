// Dates and durations as the .NET app's pages write them (#65 step 9): ShortDate, DayMonth and DurationText. The order
// comes from the translation file, the month names from this table: .NET's abbreviated ones, which its own culture data
// gives, so a change of the browser's or of Node's data does not change a page.
import type { PageTexts } from './texts.ts';

const EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS: Readonly<Record<string, readonly string[]>> = {
    en: EN,
    de: ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'],
};

type Texts = Pick<PageTexts, 'lang' | 't'>;

/** A day yyyy-MM-dd in a pattern of d, MMM and yyyy; every other character stays. */
function write(lang: string, pattern: string, day: string): string {
    const m = day.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    const month = (MONTHS[lang] ?? EN)[Number(m?.[2]) - 1];
    if (m === null || month === undefined) throw new RangeError(`not a day: ${day}`);
    return pattern.replace(/yyyy|MMM|d/g, (part) => (part === 'yyyy' ? m[1]! : part === 'MMM' ? month : String(Number(m[3]))));
}

/** ShortDate: "Mar 7, 2026", "7. März 2026". */
export const shortDate = ({ lang, t }: Texts, day: string): string => write(lang, t('MMM d, yyyy'), day);
/** DayMonth: "Mar 7", "7. März". */
export const dayMonth = ({ lang, t }: Texts, day: string): string => write(lang, t('MMM d'), day);

/** DurationText.Of: a duration in its two largest units, "2d 3h", "3h 20m" or "5m". */
export function durationText({ t }: Pick<Texts, 't'>, ms: number): string {
    const minutes = Math.trunc(ms / 60_000), hours = Math.trunc(minutes / 60), days = Math.trunc(hours / 24);
    if (days >= 1) return t('{0}d {1}h', days, hours % 24);
    if (hours >= 1) return t('{0}h {1}m', hours, minutes % 60);
    return t('{0}m', Math.max(0, minutes));
}
