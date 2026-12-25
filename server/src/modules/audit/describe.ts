// What an entry of the audit history (#236) says, in the language of whoever reads it: who, from where, what was done, with which
// thing, and a line for each value ("Quantity: 5 → 8"). The only place that makes these texts, so that the report, its print and
// its file and the window of an item say the same. It is asked inside the transaction of the report, as it looks up names
// (names.ts), and gives plain text: whoever shows it escapes it.
//
// The values were written by an older release too, or changed by hand in the file: one that cannot be read is left out or shown
// as it is, and never throws.
import { TABLES, type Column } from '../../audit/tables.ts';
import { NAMED, OWN_TABLE } from '../../audit/things.ts';
import { isProtectedSetting } from '../../accounts/protected.ts';
import { ROLES } from '../../signin/rules.ts';
import { moment } from '../../lib/ef-date.ts';
import { clockTime, today } from '../../lib/zone.ts';
import { shortDate } from '../../pages/dates.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { pictogramNames } from '../inventory/pictograms.ts';
import type { Names } from './names.ts';
import type { EntryHead, From, HistoryRow } from './read.ts';

const N = (text: string): string => text;

export interface Told {
    readonly texts: PageTexts;
    readonly names: Names;
    /** The time zone of the times in the values */
    readonly zone: string;
    /** Behind such a time, when the page shows its others in another zone */
    readonly zoneName: string | null;
    /** The most characters of a value; a longer one ends in "…" */
    readonly longest: number;
    /** The most lines of an entry; the others are only counted, as a deleted item takes all its bookings along */
    readonly most: number;
    /** The reader may see the settings a hosted site keeps to its provider (accounts/protected.ts) */
    readonly seesProtected: boolean;
}

export interface ShownThing {
    /** What kind of thing it is; null when its name says it */
    readonly kind: string | null;
    readonly name: string | null;
    readonly href: string | null;
}
export interface ShownEntry {
    readonly id: number;
    readonly at: string;
    readonly batch: number;
    readonly user: string | null;
    readonly origin: string;
    /** From the data before a restore: nothing is linked or looked up */
    readonly taken: boolean;
    readonly action: string;
    readonly thing: ShownThing | null;
    readonly changes: readonly string[];
    /** So many lines more than these */
    readonly more: number;
    /** The row stands for so many entries of one transaction */
    readonly entries: number | null;
}

/** The names of the things and of the server; a type that is not here is shown as it is. */
const THINGS: Readonly<Record<string, string>> = {
    InventoryItem: N('Item'), Location: N('Location'), Category: N('Category'), Tag: N('Tag'), NumberTemplate: N('Number template'), Client: N('Client'),
    ClientMachine: N('Machine'), Vendor: N('Vendor'), ProductMetadata: N('Product Metadata'), User: N('Account'), ApiKey: N('API key'),
    WebhookEndpoint: N('Webhook'), AppSetting: N('Setting'), Server: N('Server'),
};
const ORIGINS: Readonly<Record<From, string>> = {
    page: N('Page'), terminal: N('Terminal'), api: N('Public API'), cli: N('Command line'), server: N('Server'), taken: N('Taken over from other data'),
};
/** Where an entry comes from, in words. */
export const originText = ({ t }: PageTexts, origin: string): string => (Object.hasOwn(ORIGINS, origin) ? t(ORIGINS[origin as From]) : origin);

/** The secret columns that a person has a word for. A stamp goes with a password or a role, and an old key with the new one. */
const SECRETS: Readonly<Record<string, string | null>> = {
    PasswordHash: N('Password'), SecurityStamp: null, KeyHash: N('Key'), PreviousKeyHash: null, Secret: N('Secret'),
};

/** The names of the values of an event (audit/events.ts). */
const VALUES: Readonly<Record<string, string>> = {
    list: N('List'), rows: N('Rows'), show: N('Selection'), clientId: N('Client'), client: N('Client'), from: N('From'), to: N('To'), onlyOverdue: N('Overdue'),
    text: N('Search'), jobNumber: N('Job number'), item: N('Item'), file: N('File'), saved: N('Rows saved'), refused: N('Rows refused'), version: N('Version'),
    before: N('Version before'), migrations: N('Database changes'), added: N('New database changes'), channel: N('Channel'), status: N('Status'), change: N('Change'),
    names: N('Names'), until: N('Valid until'), removed: N('Removed entries'), recipients: N('Recipients'),
};

/** The columns that are no longer recorded, but are in older entries. */
const FORMER: Readonly<Record<string, string>> = { 'Users.AccentColor': N('Accent colour') };

const YES_NO = new Set(['LocationRequired', 'IsPublic', 'IsMetadataMatched', 'AllowPartial', 'IsLost', 'ComesBack', 'NeedsReconciliation', 'Enabled', 'IsActive', 'LeftStock']);
const DAYS = new Set(['ExpiryDate', 'PurchaseDate', 'DateOfBirth', 'LastMaintainedDate']);
const TIME = /(?:[a-z]At|^Timestamp)$/;
/** The columns with a number for each of these words, all of them kept in English (modules/texts/stored.ts). */
const WORDS: Readonly<Record<string, readonly string[]>> = {
    'InventoryItems.ItemType': ['Consumable', 'Reusable', 'Kit'], 'Users.Role': ROLES, 'MaintenanceSchedules.IntervalUnit': ['Days', 'Months', 'Years'],
    'NumberTemplates.Kind': [N('Clients'), N('Items')],
};
/** The Id of another row without a name beside it. */
const NUMBERS = new Set(['KitCheckoutId']);
/** The columns with the login name of an account. */
const LOGINS = new Set(['Username', 'WrittenOffBy']);

/** The line the app writes about a movement of the stock repeats what the entry says itself. */
const isRepeated = ({ action, username, at }: EntryHead, name: string, value: unknown): boolean =>
    (name === 'ChangeType' && value === action) || (name === 'Username' && value === username) || (name === 'Timestamp' && String(value).slice(0, 16) === at.slice(0, 16));

/** An emptied text is no value, as the recorder sees it too (audit/entries.ts). */
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A line that is only put into words when it is shown. */
type Line = () => string;
type Fields = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const side = (row: Fields, name: string): Fields => (isObject(row[name]) ? row[name] : {});

function readable(data: string): Fields {
    try {
        const value: unknown = JSON.parse(data);
        return isObject(value) ? value : {};
    } catch {
        return {};
    }
}

export class Describer {
    readonly #o: Told;

    constructor(options: Told) {
        this.#o = options;
    }

    entry({ entry, data, entries }: HistoryRow): ShownEntry {
        const { t } = this.#o.texts, values = data === null ? null : readable(data);
        const steps = list(values?.['steps']).filter((step) => typeof step === 'string');
        const changes: string[] = [];
        let more = 0;
        for (const line of values === null ? [() => t('The values were erased.')] : this.#changes(entry, values)) {
            if (changes.length < this.#o.most) changes.push(line());
            else more++;
        }
        return {
            id: entry.id, at: entry.at, batch: entry.batch, user: this.#user(entry), origin: originText(this.#o.texts, entry.origin), taken: entry.taken,
            action: [...new Set(steps.length > 0 ? steps : [entry.action])].map((step) => t(step)).join(', '),
            thing: this.#thing(entry, values), changes, more, entries,
        };
    }

    #user({ userId, username, origin, keyName, taken }: EntryHead): string | null {
        if (keyName !== null) return keyName;
        if (userId === null && username === null) return origin === 'server' ? this.#o.texts.t('Server') : null;
        return this.#o.names.account(username, taken ? null : userId);
    }

    #thing({ type, entityId: id, taken }: EntryHead, values: Fields | null): ShownThing | null {
        const { names, texts: { t } } = this.#o;
        if (type === null || type === 'Server') return null;
        const kind = Object.hasOwn(THINGS, type) ? t(THINGS[type]!) : type, then = typeof values?.['name'] === 'string' ? values['name'] : null;
        // Such a name is a text of ours: the "unknown name" of a failed sign-in
        if (id === null) return { kind, name: type === 'User' && then !== null ? t(then) : then, href: null };
        if (taken) return { kind, name: type === 'User' ? names.account(then) : then, href: null };
        const href = names.page(type, id), today = names.today(type, id);
        if (type === 'Client') return { kind: href === null ? null : kind, name: names.client(id), href };
        if (type === 'User') return { kind, name: names.account(then ?? names.everKnown(type, id), id) ?? `#${id}`, href };
        // What it was called then; a machine by what it is called now, as its entries hold only its number
        return { kind, name: this.#short((type === 'ClientMachine' ? today ?? then : then ?? today) || `#${id}`), href };
    }

    #short(text: string): string {
        const { longest } = this.#o;
        return text.length <= longest ? text : `${text.slice(0, longest).replace(/[\uD800-\uDBFF]$/, '')}…`;
    }

    /** The account of the provider, of which a hosted site only sees that something changed; one of other data by its login name, as its number means nothing here. */
    #isProvider({ type, entityId, taken }: EntryHead, values: Fields, rows: readonly Fields[]): boolean {
        const { names } = this.#o;
        if (!taken || type !== 'User') return names.isProvider(type, entityId);
        return [values['name'], ...rows.flatMap((row) => [side(row, 'old')['Username'], side(row, 'new')['Username']])].some(names.isProviderName);
    }

    /** A setting that a hosted site keeps to its provider: its key is the name of the entry, and in a row that got another key both are. */
    #isProtected({ type }: EntryHead, values: Fields, rows: readonly Fields[]): boolean {
        return type === 'AppSetting' && !this.#o.seesProtected
            && [values['name'], ...rows.flatMap((row) => [side(row, 'old')['Key'], side(row, 'new')['Key']])].some((key) => typeof key === 'string' && isProtectedSetting(key));
    }

    *#changes(entry: EntryHead, values: Fields): Generator<Line> {
        const { texts: { t, tn } } = this.#o, own = OWN_TABLE.get(entry.type ?? '');
        const count = (name: string): number | null => (Number.isSafeInteger(values[name]) ? values[name] as number : null);
        const rows = list(values['rows']).filter(isObject), unlinked = count('unlinked') ?? 0, erased = count('erased');
        const events = isObject(values['values']) ? values['values'] : {}, hidden = isObject(values['hidden']) ? values['hidden'] : {};
        const secret = this.#isProvider(entry, values, rows) || this.#isProtected(entry, values, rows);
        // First what changed of the thing itself, then what belongs to it
        for (const row of rows) if (row['table'] === own) yield* this.#row(entry, row, secret);
        for (const row of rows) if (row['table'] !== own) yield* this.#row(entry, row, secret);
        if (unlinked > 0) yield () => tn(unlinked, '{0} checkout no longer points to it', '{0} checkouts no longer point to it');
        if (erased !== null) yield () => tn(erased, 'The values of {0} entry were erased', 'The values of {0} entries were erased');
        for (const [name, value] of Object.entries(events)) if (!isEmpty(value) && !(Array.isArray(value) && value.length === 0)) yield () => this.#fact(entry, name, value);
        for (const name of Object.keys(hidden)) yield () => t('{0} (the value is not kept)', this.#factName(name));
    }

    #factName(name: string): string {
        return Object.hasOwn(VALUES, name) ? this.#o.texts.t(VALUES[name]!) : name;
    }

    #fact(entry: EntryHead, name: string, value: unknown): string {
        const { texts, names } = this.#o, { t } = texts;
        if (name === 'more' && Number.isSafeInteger(value)) return t('{0} more failed sign-ins', value as number);
        const word = (): string => {
            if (name === 'list') switch (value) {
                case 'inventory': return t('Inventory');
                case 'checkouts': return t('Checkouts');
                case 'jobs': return t('Jobs');
                case 'lost': return t('Lost Items');
                case 'written-off': return t('Written-Off Items');
                case 'client': return t('Checkouts of the client');
                case 'summary': return t('Summary');
            }
            if (name === 'show') switch (value) {
                case 'Out': return t('Out now');
                case 'All': return t('Everything');
                case 'WrittenOff': return t('Written off');
                case 'Returned': case 'Lost': case 'Used': case 'Reusable': return t(String(value));
            }
            if (name === 'change' && (value === 'saved' || value === 'removed')) return value === 'saved' ? t('Saved') : t('Removed');
            if (name === 'onlyOverdue') return t('yes');
            if (name === 'until' || name === 'from' || name === 'to') return this.#day(value);
            if (name === 'clientId' && Number.isSafeInteger(value)) return entry.taken ? `#${String(value)}` : names.client(value as number);
            return this.#plain(value);
        };
        return `${this.#factName(name)}: ${word()}`;
    }

    /** The lines of a changed row, in the order of its columns in the list. secret: of its values only that they changed; the key of a setting is its name. */
    *#row(entry: EntryHead, row: Fields, secret: boolean): Generator<Line> {
        const { t } = this.#o.texts, table = String(row['table']), listed = Object.hasOwn(TABLES, table) ? TABLES[table] : undefined;
        const columns: Readonly<Record<string, Column>> = listed !== undefined && 'columns' in listed ? listed.columns : {};
        const old = side(row, 'old'), now = side(row, 'new'), hidden = side(row, 'hidden');
        const names = new Set([...Object.keys(columns), ...Object.keys(old), ...Object.keys(now), ...Object.keys(hidden)]);
        for (const name of names) {
            const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
            const label = typeof column === 'object' ? column.label : Object.hasOwn(SECRETS, name) ? SECRETS[name] : FORMER[`${table}.${name}`] ?? name;
            // The name of the account is beside its Id
            if (label === null || label === undefined || (table === 'StockMovements' && 'new' in row && isRepeated(entry, name, now[name])) || (name === 'UserId' && (old['Username'] ?? now['Username']) !== undefined)) continue;
            if (name in hidden) {
                yield () => (hidden[name] === 'set' ? t('{0} set (the value is not kept)', t(label)) : hidden[name] === 'removed' ? t('{0} removed (the value is not kept)', t(label))
                    : t('{0} changed (the value is not kept)', t(label)));
                continue;
            }
            const from = old[name], to = now[name], shown = (value: unknown): string => (secret && name !== 'Key' ? '…' : this.#value(entry, table, name, value));
            if (!isEmpty(from) && !isEmpty(to)) yield () => t('{0}: {1} → {2}', t(label), shown(from), shown(to));
            else if (!isEmpty(to)) yield () => t('{0}: set to {1}', t(label), shown(to));
            else if (!isEmpty(from)) yield () => t('{0}: {1} removed', t(label), shown(from));
        }
    }

    #value({ taken }: EntryHead, table: string, name: string, value: unknown): string {
        const { names, texts: { t } } = this.#o, id = Number.isSafeInteger(value) ? value as number : null;
        // A row with a name beside its Id
        if (isObject(value) && 'id' in value) return typeof value['name'] === 'string' && value['name'] !== '' ? this.#short(value['name']) : `#${String(value['id'])}`;
        if (YES_NO.has(name) && (id === 0 || id === 1)) return id === 1 ? t('yes') : t('no');
        const word = id === null ? undefined : WORDS[`${table}.${name}`]?.[id];
        if (word !== undefined) return t(word);
        if (name === 'ChangeType' || name === 'SignalWord') return t(String(value));
        if (name === 'Pictograms' && typeof value === 'string') return this.#short(pictogramNames(value).map((each) => t(each)).join('; '));
        if (DAYS.has(name)) return this.#day(value);
        if (TIME.test(name)) return this.#time(value);
        if (name in NAMED || NUMBERS.has(name)) return `#${String(value)}`;
        if (id !== null && name === 'ClientId') return taken ? `#${id}` : names.client(id);
        if (id !== null && name === 'InstalledInClientMachineId') return (taken ? null : names.today('ClientMachine', id)) || `#${id}`;
        if (id !== null && (name === 'UserId' || name === 'CreatedByUserId')) return (taken ? null : names.account(null, id)) ?? `#${id}`;
        if (LOGINS.has(name) && typeof value === 'string') return names.account(value)!;
        return this.#plain(value);
    }

    #plain(value: unknown): string {
        if (Array.isArray(value)) return this.#short(value.map(String).join(', '));
        // The beginning of a text that was too long to keep
        if (isObject(value)) return typeof value['cut'] === 'string' ? this.#short(`${value['cut']}…`) : this.#short(JSON.stringify(value));
        if (typeof value === 'number' && !Number.isInteger(value)) return new Intl.NumberFormat(this.#o.texts.lang, { useGrouping: false, maximumFractionDigits: 20 }).format(value);
        return this.#short(String(value));
    }

    #day(value: unknown): string {
        const day = /^(\d{4}-(?:0[1-9]|1[0-2])-\d\d)/.exec(String(value));
        return day === null ? this.#plain(value) : shortDate(this.#o.texts, day[1]!);
    }

    #time(value: unknown): string {
        const { texts, zone, zoneName } = this.#o;
        try {
            const { ms } = moment(value);
            return `${shortDate(texts, today(zone, ms))} ${clockTime(zone, ms)}${zoneName === null ? '' : ` (${zoneName})`}`;
        } catch {
            return this.#plain(value);
        }
    }
}
