// What the list of the software and the licences (#459) can be narrowed down to, for its page (view.ts) and for the report (modules/reports/data/software.ts).
import { trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import { labelOf } from '../../stock/software-label.ts';
import { isLicence, softwareState, type SoftwareEntry } from '../../stock/software-read.ts';
import type { SoftwareKind } from '../../stock/software.ts';
import type { Translate } from '../texts/catalog.ts';

export type Kinds = 'all' | SoftwareKind;
/**
 * current: what has not expired, or is on a device all the same. due: what ends or needs a check (stock/software-due.ts). free: licences that have not expired and have a free seat. noend: software on a device
 * whose end nobody entered. unused: software on no device
 */
export const SHOWN = ['current', 'due', 'free', 'noend', 'unused', 'expired', 'all'] as const;
export type Shown = (typeof SHOWN)[number];

export interface Asked {
    readonly query: string | null;
    readonly kind: Kinds;
    readonly show: Shown;
}
type Choices<T extends string> = readonly (readonly [value: T, text: string])[];
export const kindChoices = (t: Translate): Choices<Kinds> => [['all', t('Software and licences')], ['licence', t('Licences')], ['software', t('Software')]];
export const shownChoices = (t: Translate): Choices<Shown> => [
    ['current', t('Not expired or still on a device')], ['due', t('Due')], ['free', t('With free seats')], ['noend', t('Without an end date')], ['unused', t('On no device')],
    ['expired', t('Expired')], ['all', t('Everything')],
];

/** It has expired, and a device has it. */
export const isLate = (entry: SoftwareEntry, today: string): boolean => entry.used > 0 && softwareState(entry, today) === 'expired';

/** The entries that are asked for; what has expired and is still on a device comes first. due: the Ids of those there is something to do about */
export function chosen(entries: readonly SoftwareEntry[], today: string, { query, kind, show }: Asked, due: ReadonlySet<number>): SoftwareEntry[] {
    const text = query === null ? '' : upperOrdinal(trimNet(query));
    const isIn = (entry: SoftwareEntry): boolean => {
        const isExpired = softwareState(entry, today) === 'expired', { seats, used, endsOn } = entry;
        switch (show) {
            case 'current': return !isExpired || used > 0;
            case 'due': return due.has(entry.id);
            case 'free': return seats !== null && !isExpired && used < seats;
            case 'noend': return seats === null && used > 0 && endsOn === null;
            case 'unused': return seats === null && used === 0;
            case 'expired': return isExpired;
            case 'all': return true;
        }
    };
    const isShown = (entry: SoftwareEntry): boolean =>
        (kind === 'all' || isLicence(entry) === (kind === 'licence')) && isIn(entry)
            && (text === '' || upperOrdinal(labelOf(entry.name, entry.version)).includes(text));
    const found = entries.filter(isShown);
    return [...found.filter((entry) => isLate(entry, today)), ...found.filter((entry) => !isLate(entry, today))];
}
