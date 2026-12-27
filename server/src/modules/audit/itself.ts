// What the entries of the audit history (#236) about itself say: what a restore made of it (audit/carry.ts), that its end is
// missing, that a protection was put back (both audit/head-note.ts), that old entries were deleted (audit/cut.ts), and what a check by hand
// found (check-now.ts, whose screen has the same words). describe.ts asks for each value of such an entry.
import type { FaultKind } from '../../audit/check.ts';
import { LOST } from '../../audit/carry.ts';
import { SHORTENED } from '../../audit/chain.ts';
import { GAP } from '../../audit/head-note.ts';
import type { PageTexts } from '../../pages/texts.ts';

const N = (text: string): string => text;

type Values = Readonly<Record<string, unknown>>;
/** What a value says: a name with a text, a whole sentence, or null when another line says it. */
export type Said = { readonly field: string; readonly now: string } | { readonly sentence: string } | null;

export interface Say {
    readonly t: PageTexts['t'];
    readonly time: (value: unknown) => string;
    /** A check value, short where a person reads it */
    readonly sum: (value: string) => string;
}

/** A check value as a person reads it on a screen. */
export const shortSum = (hash: string): string => hash.slice(0, 12);
/** The entry of a check by hand. */
export const CHECKED = 'HistoryChecked';
const ACTIONS: ReadonlySet<string> = new Set(['BackupRestored', 'HistoryGap', 'HistoryUnprotected', SHORTENED]);

/** Whose history is there after a restore. */
const FROM: Readonly<Record<string, string>> = {
    current: N('The data before the restore'), joined: N('The backup, with entries of the data before the restore'), backup: N('The backup'), lost: N('The backup'),
};
const FAULTS: Readonly<Record<FaultKind, string>> = {
    changed: N('entry {0} was changed'), missing: N('entries are missing before number {0}'), 'values-changed': N('the values of entry {0} were changed'),
    'values-missing': N('the values of entry {0} are missing'), cut: N('entries before number {0} were deleted'),
};
/** The faults with the value that holds the number of the entry. */
const FAULT_OF: Readonly<Record<string, readonly [label: string, at: string]>> = {
    fault: [N('Fault in the data before the restore'), 'faultAt'], backupFault: [N('Fault in the backup'), 'backupFaultAt'],
};
const TIMES: Readonly<Record<string, string>> = {
    backupUntil: N('Last entry of the backup'), expectedAt: N('Last known entry'), repaired: N('Protection put back'),
    from: N('Oldest deleted entry'), to: N('Newest deleted entry'),
};
const SUMS: Readonly<Record<string, string>> = { expectedHash: N('Check value of the expected entry'), lastHash: N('Check value of the last entry here') };

const entryOf = <V>(map: Readonly<Record<string, V>>, key: unknown): V | undefined => (typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined);

/** The values of a check that could not read the history. */
export const UNREADABLE = { fault: 'unreadable' } as const;
/** What a check found, as whole sentences. */
const FOUND: Readonly<Record<FaultKind, string>> = {
    changed: N('Entry {0} was changed.'), 'values-changed': N('Entry {0} was changed.'), missing: N('Entries are missing before {0}.'),
    'values-missing': N('The values of entry {0} are missing.'), cut: N('Old entries were deleted, and the history does not say so.'),
};

/** The values of a check. The first line says it all when nothing is wrong, also that old entries were deleted. A changed file can hold any number. */
function ofCheck(values: Values, name: string, { t: text, time, sum }: Say): Said | undefined {
    // A text is only filled with a number that is exact
    const t: Say['t'] = (sentence, ...filled) => text(sentence, ...filled.map((one) => (typeof one === 'number' && !Number.isSafeInteger(one) ? String(one) : one)));
    const number = (of: string): number | null => (Number.isInteger(values[of]) ? values[of] as number : null), value = number(name);
    const [entries, expected, last, deleted, fault] = [number('entries'), number('expected'), number('last'), number('deleted'), entryOf(FOUND, values['fault'])];
    const isSound = values['fault'] === undefined && values['expected'] === undefined;
    if (name === 'fault') {
        if (values['fault'] === UNREADABLE.fault) return { sentence: t('The history could not be read to its end. The database is damaged or cannot be read; the server\'s log names the reason.') };
        const at = number('faultAt');
        if (fault === undefined || at === null) return undefined;
        return { sentence: values['fault'] === 'cut' ? t(fault) : `${t(fault, at)} ${t('Entries after this one could not be judged.')}` };
    }
    if (name === 'deletedAt') return deleted === null ? undefined : null;
    if (name === 'note') return typeof values[name] !== 'string' ? undefined : { sentence: t('The end of the history could not be compared, as the server has no usable note of the last entry. Entries removed there would not be noticed.') };
    if (name === 'expectedHash') return typeof values[name] === 'string' ? { field: t(SUMS[name]!), now: sum(values[name]) } : undefined;
    if (value === null) return undefined;
    switch (name) {
        case 'entries':
            if (!isSound) return { field: t('Entries checked without a fault'), now: String(value) };
            if (deleted !== null) return { sentence: t('{0} entries checked. None of them was changed. The {1} entries before them were deleted at the end of the keep time, the last time on {2}.', value, deleted, time(values['deletedAt'])) };
            return { sentence: number('gaps') === null && values['note'] === undefined ? t('{0} entries checked. None was changed or removed.', value) : t('{0} entries checked. None of them was changed.', value) };
        case 'faultAt': return fault === undefined ? undefined : null;
        // An entry with that number is there, so it is another one
        case 'expected': return last === null ? undefined : { sentence: last < value ? t(GAP, value, last) : t('Entry {0} is not the one that the server noted. The end of the history was removed or written anew.', value) };
        case 'last': return expected === null ? undefined : null;
        case 'deleted': return isSound && entries !== null ? null : { field: t('Number of deleted entries'), now: String(value) };
        case 'erased': return { field: t('Entries without values, as a client or an account was deleted'), now: String(value) };
        case 'gaps': return { field: t('Entries that tell of a gap or a fault'), now: String(value) };
        default: return undefined;
    }
}

/** undefined: it is none of these values, or not what the app writes there, and is shown as it is. */
export function aboutItself(action: string, values: Values, name: string, say: Say): Said | undefined {
    if (action === CHECKED) return ofCheck(values, name, say);
    const { t, time, sum } = say;
    if (!ACTIONS.has(action)) return undefined;
    const value = values[name], isNumber = (of: string): boolean => Number.isSafeInteger(values[of]);
    const when = entryOf(TIMES, name), hash = entryOf(SUMS, name), fault = entryOf(FAULT_OF, name);
    if (when !== undefined) return { field: t(when), now: time(value) };
    if (hash !== undefined) return value === '' ? null : typeof value === 'string' ? { field: t(hash), now: sum(value) } : undefined;
    if (fault !== undefined) {
        const what = entryOf(FAULTS, value);
        return what === undefined || !isNumber(fault[1]) ? undefined : { field: t(fault[0]), now: t(what, values[fault[1]] as number) };
    }
    const saidBy = Object.entries(FAULT_OF).find(([, [, at]]) => at === name)?.[0];
    if (saidBy !== undefined) return entryOf(FAULTS, values[saidBy]) !== undefined && isNumber(name) ? null : undefined;
    const isGap = isNumber('expected') && isNumber('last');
    switch (name) {
        case 'history': {
            const from = entryOf(FROM, value);
            return from === undefined ? undefined : { field: t('Audit history from'), now: t(from) };
        }
        case 'entries': return { field: t('Number of deleted entries'), now: String(value) };
        case 'takenOver': return value === 0 ? null : { field: t('Entries that were not in the backup'), now: String(value) };
        // The other note says the same as whose history it is
        case 'note': return value === LOST ? { sentence: t(LOST) } : entryOf(FROM, values['history']) === undefined ? undefined : null;
        case 'expected': return isGap ? { sentence: t(GAP, values['expected'] as number, values['last'] as number) } : undefined;
        case 'last': return isGap ? null : undefined;
        case 'backupSet': return { field: t('Backup set with the newer entries'), now: String(value) };
        case 'triggers': return { field: t('Protection that was missing'), now: Array.isArray(value) ? value.join(', ') : String(value) };
        default: return undefined;
    }
}
