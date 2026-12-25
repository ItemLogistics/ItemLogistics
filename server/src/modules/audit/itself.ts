// What the entries of the audit history (#236) about itself say: what a restore made of it (audit/carry.ts), that its end is
// missing, that a protection was put back (both audit/head-note.ts), and that old entries were deleted (audit/cut.ts). describe.ts
// asks for each value of such an entry.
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

/** undefined: it is none of these values, or not what the app writes there, and is shown as it is. */
export function aboutItself(action: string, values: Values, name: string, { t, time, sum }: Say): Said | undefined {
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
