// The query of the Reports page and its exports (#65 step 9), read once, so the page, its print and its file show the
// same. Each key is read as the .NET app read it: ?tab= counts by its first value; the filters by all values joined
// with commas, empty ones left out; and a switch (show=writtenoff, overdue=true, numbered=true) only as the one value of its key.
import { queryValues } from '../../lib/aspnet-query.ts';
import { parseDateInput } from '../../lib/date-input.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { reportChoice } from '../../lib/dotnet-enum.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { addDays } from '../../lib/zone.ts';
import { KINDS } from '../audit/kinds.ts';
import { FROMS, type By } from '../audit/read.ts';
import { REFUSALS, type HistoryQuery } from '../audit/report.ts';
import type { CheckoutFilter } from './data/checkout-list.ts';
import type { JobFilter } from './data/jobs.ts';
import type { PieceFilter } from './data/pieces.ts';
import type { SoftwareFilter } from './data/software.ts';
import { SHOWN } from '../software/filter.ts';
import { tabOf, type Gates, type Tab } from './tabs.ts';

/** The states of a checkout list, in the order of .NET's enum, whose numbers a query may name too. */
export const CHECKOUT_STATES = ['Out', 'Returned', 'Lost', 'WrittenOff', 'Used', 'All'] as const;
export type CheckoutState = (typeof CHECKOUT_STATES)[number];
/**
 * The other lists of what is open, by name only: what people have, what is installed in machines (#11), what of that is
 * expected back from a client, what is in check (#9), and what is set aside in prepared orders (#454).
 * They are no states: the numbers count in CHECKOUT_STATES, and the file of a client (clients/history.ts) knows no others.
 */
export const REPORT_VIEWS = ['People', 'Installed', 'ExpectedBack', 'InCheck', 'Prepared'] as const;
/** What the report Checked Out can show. */
export type CheckoutShow = CheckoutState | (typeof REPORT_VIEWS)[number];
/** Whether it is a list of what is open: it has no period, as nothing in it ended. */
export const isOpen = (show: CheckoutShow): boolean => show === 'Out' || (REPORT_VIEWS as readonly string[]).includes(show);
/** Whether it lists parts in machines. */
export const isInstalled = (show: CheckoutShow): boolean => show === 'Installed' || show === 'ExpectedBack';
/** Whether something in it can be overdue. */
export const canBeOverdue = (show: CheckoutShow): boolean => show === 'Out' || show === 'People';

/** The lines of the Jobs report, in the order of .NET's enum. */
export const JOB_LINES = ['All', 'Reusable', 'Out', 'Returned', 'Lost', 'WrittenOff', 'Used'] as const;
export type JobLines = (typeof JOB_LINES)[number];

/** What the Barcode Sheet has labels of; seals only while their module is on. */
export const LABEL_KINDS = ['items', 'locations', 'serials', 'seals'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

/** The days the lists of what ended go back when the address names no first day. */
const DEFAULT_DAYS = 30;

/** Days yyyy-MM-dd; null for an open side. */
export interface Days {
    readonly from: string | null;
    readonly to: string | null;
}

export interface ReportQuery {
    readonly tab: Tab;
    readonly checkouts: CheckoutFilter;
    readonly jobs: JobFilter;
    /** Lost Items: what was written off, in a period, instead of what is lost */
    readonly lost: Days & { readonly writtenOff: boolean };
    /** Serial numbers (#457) */
    readonly pieces: PieceFilter;
    /** Software (#459) */
    readonly software: SoftwareFilter;
    /** Barcode Sheet: what it has labels of, and the Id to tick: of a location, or of the item whose pieces are ticked (serials) */
    readonly labels: { readonly show: LabelKind; readonly pick: string };
    readonly activity: Days;
    /** Audit history (#236) */
    readonly audit: HistoryQuery;
}

/** StringValues.ToString: the values joined with commas, empty ones left out; '' without the key. */
const joined = (url: string, name: string): string => queryValues(url, name).filter((v) => v !== '').join(',');
/** A text to search for: trimmed, null for none. */
const text = (url: string, name: string): string | null => trimNet(joined(url, name)) || null;
/** Exactly one value, exactly this one. */
function exact(url: string, name: string, value: string): boolean {
    const values = queryValues(url, name);
    return values.length === 1 && values[0] === value;
}
const day = (url: string, name: string): string | null => parseDateInput(joined(url, name));
const days = (url: string): Days => ({ from: day(url, 'from'), to: day(url, 'to') });

/** What was agreed with a client (#461): the Id of an entry, or any. One that does not exist finds nothing, as with a client. Not asked for while there is none. */
function service(url: string, { services }: Gates): Pick<CheckoutFilter, 'service'> {
    const asked = trimNet(joined(url, 'service')), one = asked === 'any' ? asked : tryParseInt(asked);
    return services && one !== null ? { service: one } : {};
}

function checkouts(url: string, gates: Gates, today: string): CheckoutFilter {
    const asked = joined(url, 'show'), state = reportChoice(asked, CHECKOUT_STATES, 'Out');
    // What was used is no checkout; its lines are only in the window of a client
    const show = REPORT_VIEWS.find((view) => equalsIgnoreCase(view, trimNet(asked))) ?? (state === 'Used' ? 'Out' : state);
    const shared = { clientId: tryParseInt(joined(url, 'client')), ...service(url, gates), text: text(url, 'q'), withUsed: false, withInstalled: true };
    if (isOpen(show)) return { show, ...shared, from: null, to: null, onlyOverdue: canBeOverdue(show) && exact(url, 'overdue', 'true') };
    // Without a first day in the address the last 30 days, or the list would hold everything that ever came back
    const from = queryValues(url, 'from').length > 0 ? day(url, 'from') : addDays(today, -DEFAULT_DAYS);
    return { show, ...shared, from, to: day(url, 'to'), onlyOverdue: false };
}

/** Whose entries: the Id of an account, key-<Id> of the public API, or server. */
function by(name: string): By | null {
    const key = /^key-(\d+)$/.exec(name)?.[1], id = tryParseInt(key ?? name);
    return name === 'server' ? name : id === null ? null : key === undefined ? { account: id } : { key: id };
}
function audit(url: string): HistoryQuery {
    const id = (name: string): number | null => tryParseInt(joined(url, name));
    // The form sends the chosen item along with its field: an emptied field means no item, one that is not there the chosen one
    const find = text(url, 'find'), emptied = find === null && queryValues(url, 'find').length > 0;
    return {
        ...days(url), by: by(joined(url, 'user')), kind: KINDS.find((kind) => exact(url, 'kind', kind)) ?? null, origin: FROMS.find((from) => exact(url, 'origin', from)) ?? null,
        item: emptied ? null : id('item'), find, batch: id('batch'), before: id('before'), after: id('after'),
        print: exact(url, 'print', 'true'), refused: REFUSALS.find((refusal) => exact(url, 'refused', refusal)) ?? null,
    };
}
export const byKey = (who: By | null): string | null => (who === null ? null : who === 'server' ? who : 'key' in who ? `key-${who.key}` : String(who.account));
/** The keys of an address that asks for the same entries: only what is set. */
export function auditAsk({ from, to, by: who, kind, origin, item, find, batch }: HistoryQuery): Record<string, string> {
    const asked = batch !== null ? { batch: String(batch) } : { from, to, user: byKey(who), kind, origin, item: item === null ? null : String(item), find };
    return Object.fromEntries(Object.entries(asked).filter((entry): entry is [string, string] => entry[1] !== null));
}

/** What the list of the pieces is asked for; what is not shown now is not asked for either: without the module of the additional number, and without a condition. */
function pieces(url: string, { modules, conditions }: Gates): PieceFilter {
    const asked = trimNet(joined(url, 'condition')), id = tryParseInt(asked);
    const one = asked === 'any' || asked === 'none' ? asked : conditions.find((c) => c.id === id)?.id ?? null;
    return { text: text(url, 'q'), onlyNumbered: modules['asset-number'] === true && exact(url, 'numbered', 'true'), condition: conditions.length === 0 ? null : one };
}

/** today: the day in the site's time zone. */
export function reportQuery(url: string, gates: Gates, today: string): ReportQuery {
    const tab = queryValues(url, 'tab')[0];
    const writtenOff = exact(url, 'show', 'writtenoff');
    return {
        tab: tabOf(isBlank(tab) ? null : tab!, gates),
        checkouts: checkouts(url, gates, today),
        jobs: {
            client: text(url, 'client'), jobNumber: text(url, 'job'), item: text(url, 'item'),
            show: reportChoice(joined(url, 'show'), JOB_LINES, 'All'),
        },
        lost: { writtenOff, ...(writtenOff ? days(url) : { from: null, to: null }) },
        pieces: pieces(url, gates),
        software: { text: text(url, 'q'), kind: (['licence', 'software'] as const).find((kind) => exact(url, 'kind', kind)) ?? 'all', show: SHOWN.find((show) => exact(url, 'show', show)) ?? 'current' },
        labels: { show: LABEL_KINDS.find((kind) => exact(url, 'show', kind) && (kind !== 'seals' || gates.modules['seals'] === true)) ?? 'items', pick: joined(url, 'pick') },
        activity: days(url),
        audit: audit(url),
    };
}
