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
import { kindChoices, shownChoices } from '../software/filter.ts';
import { aboutItself, shortSum } from './itself.ts';
import { KINDS, type Kind } from './kinds.ts';
import type { Names } from './names.ts';
import type { EntryHead, From, HistoryRow } from './read.ts';
import { settingName, switchText } from './setting-names.ts';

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
    /** Days in the values as 2026-03-02 and times as 2026-03-02 09:05 (UTC), for a file */
    readonly plainTimes?: boolean;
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

/** A line of an entry: a value with what it was and what it is, or a sentence, which is all in its field. */
export interface Change {
    readonly field: string;
    readonly old: string | null;
    readonly now: string | null;
    /** The whole line in words */
    readonly told: string;
}
/** An entry for a file: all of it, each part in a cell of its own. */
export interface WholeEntry {
    readonly head: EntryHead;
    /** The account by its name; null for a key, the server itself and somebody not signed in */
    readonly user: string | null;
    readonly origin: string;
    readonly action: string;
    readonly thing: string | null;
    readonly name: string | null;
    /** To be read once */
    readonly changes: Iterable<Change>;
}

/** The names of the things and of the server; a type that is not here is shown as it is. */
const THINGS: Readonly<Record<string, string>> = {
    InventoryItem: N('Item'), Location: N('Location'), Category: N('Category'), Tag: N('Tag'), Condition: N('Condition'), NumberTemplate: N('Number template'), Client: N('Client'),
    ClientMachine: N('Machine'), Vendor: N('Vendor'), ProductMetadata: N('Product Metadata'), User: N('Account'), ApiKey: N('API key'),
    WebhookEndpoint: N('Webhook'), AppSetting: N('Setting'), PreparedOrder: N('Prepared order'), ClientService: N('Contract'), Software: N('Software'), Server: N('Server'),
};
const ORIGINS: Readonly<Record<From, string>> = {
    page: N('Page'), terminal: N('Terminal'), api: N('Public API'), cli: N('Command line'), server: N('Server'), taken: N('Taken over from other data'),
};
/** Where an entry comes from, in words. */
export const originText = ({ t }: PageTexts, origin: string): string => (Object.hasOwn(ORIGINS, origin) ? t(ORIGINS[origin as From]) : origin);

export function kindText({ t }: PageTexts, kind: Kind): string {
    switch (kind) {
        case 'stock': return t('Stock');
        case 'items': return t('Items');
        case 'catalogue': return t('Catalogue');
        case 'clients': return t('Clients and vendors');
        case 'accounts': return t('Accounts and sign-in');
        case 'settings': return t('Settings');
        case 'data': return t('Export and backup');
        case 'server': return t('Server');
    }
}

/** The secret columns that a person has a word for, some only in their table. A stamp goes with a password or a role, and an old key with the new one. */
const SECRETS: Readonly<Record<string, string | null>> = {
    PasswordHash: N('Password'), SecurityStamp: null, KeyHash: N('Key'), PreviousKeyHash: null, Secret: N('Secret'), ForName: N('For'), Wanted: N('Wanted'),
    'ClientServices.Name': N('Name'), 'ClientServices.Number': N('Number'), 'ClientServices.Notes': N('Notes'),
    'SoftwareEntries.LicenceKey': N('Licence key'), 'SoftwareEntries.Notes': N('Notes'),
};
function secretWord(table: string, name: string): string | null {
    const key = [`${table}.${name}`, name].find((key) => Object.hasOwn(SECRETS, key));
    return key === undefined ? name : SECRETS[key] ?? null;
}

/** The names of the values of an event (audit/events.ts). */
const VALUES: Readonly<Record<string, string>> = {
    list: N('List'), rows: N('Rows'), show: N('Selection'), clientId: N('Client'), client: N('Client'), from: N('From'), to: N('To'), onlyOverdue: N('Overdue'), onlyNumbered: N('Additional number'), condition: N('Condition'), service: N('Contract'),
    text: N('Search'), jobNumber: N('Job number'), item: N('Item'), file: N('File'), saved: N('Rows saved'), refused: N('Rows refused'), version: N('Version'),
    before: N('Version before'), migrations: N('State of the database'), added: N('New database changes'), channel: N('Channel'), status: N('Status'), change: N('Change'),
    user: N('User'), apiKey: N('API key'), kind: N('Kind'), origin: N('From where'), batch: N('Change'), names: N('Names'), until: N('Valid until'), removed: N('Removed entries'), recipients: N('Recipients'),
};

const YES_NO = new Set(['LocationRequired', 'IsPublic', 'IsMetadataMatched', 'AllowPartial', 'IsLost', 'ComesBack', 'NeedsReconciliation', 'Enabled', 'IsActive', 'LeftStock', 'HasSoftware']);
const DAYS = new Set(['ExpiryDate', 'PurchaseDate', 'DateOfBirth', 'LastMaintainedDate', 'ReviewOn', 'StartsOn', 'EndsOn', 'NextCheckOn', 'CheckedOn', 'EndSeenFor']);
const TIME = /(?:[a-z]At|^Timestamp)$/;
/** The columns with a number for each of these words, all of them kept in English (modules/texts/stored.ts). */
const WORDS: Readonly<Record<string, readonly string[]>> = {
    'InventoryItems.ItemType': ['Consumable', 'Reusable', 'Kit'], 'Users.Role': ROLES, 'MaintenanceSchedules.IntervalUnit': ['Days', 'Months', 'Years'],
    'SoftwareEntries.CheckUnit': ['Days', 'Months', 'Years'], 'NumberTemplates.Kind': [N('Clients'), N('Items')],
};
/** How a prepared order ended, and a seal. */
const OUTCOMES: Readonly<Record<string, string>> = { HandedOver: N('Handed over'), Cancelled: N('Cancelled'), Broken: N('Seal broken'), Opened: N('Seal opened') };
/** The rows that only tie two things together: without the row the other thing is "removed" from this one. */
const LINKS = new Set(['InventoryItemTags.TagId', 'KitComponents.ComponentItemId', 'CheckPlaces.LocationId']);
/** The Id of another row without a name beside it. */
const NUMBERS = new Set(['KitCheckoutId', 'CheckoutRecordId']);
/** The things behind the numbers of an event. */
const NUMBERED: Readonly<Record<string, string>> = { item: 'InventoryItem', user: 'User', apiKey: 'ApiKey', condition: 'Condition', service: 'ClientService', batch: '' };
/** The columns with the login name of an account. */
const LOGINS = new Set(['Username', 'WrittenOffBy', 'ReadyBy', 'CreatedBy', 'EndedBy', 'CheckedBy', 'SealedBy', 'LookedBy']);

/** The line the app writes about a movement of the stock repeats what the entry says itself. */
const isRepeated = ({ action, username, at }: EntryHead, name: string, value: unknown): boolean =>
    (name === 'ChangeType' && value === action) || (name === 'Username' && value === username) || (name === 'Timestamp' && String(value).slice(0, 16) === at.slice(0, 16));

/** An emptied text is no value, as the recorder sees it too (audit/entries.ts). */
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A line that is only put into words when it is shown. */
type Line = () => Change;
const sentence = (text: string): Change => ({ field: text, old: null, now: null, told: text });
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

/** A time of the history in the zone of the site; zoneName: behind it, when the page shows its others in another one. null: it is no time. */
export function timeText(texts: PageTexts, zone: string, zoneName: string | null, value: unknown, plain = false): string | null {
    try {
        const { ms, key } = moment(value);
        if (plain) return `${key.slice(0, 16)} (UTC)`;
        return `${shortDate(texts, today(zone, ms))} ${clockTime(zone, ms)}${zoneName === null ? '' : ` (${zoneName})`}`;
    } catch {
        return null;
    }
}

export class Describer {
    readonly #o: Told;

    constructor(options: Told) {
        this.#o = options;
    }

    entry({ entry, data, entries }: HistoryRow): ShownEntry {
        const values = data === null ? null : readable(data), changes: string[] = [];
        let more = 0;
        for (const line of this.#lines(entry, values)) {
            if (changes.length < this.#o.most) changes.push(line().told);
            else more++;
        }
        return {
            id: entry.id, at: entry.at, batch: entry.batch, user: this.#user(entry), origin: originText(this.#o.texts, entry.origin), taken: entry.taken,
            action: this.#action(entry, values), thing: this.#thing(entry, values), changes, more, entries,
        };
    }

    whole({ entry, data }: Pick<HistoryRow, 'entry' | 'data'>): WholeEntry {
        const values = data === null ? null : readable(data);
        return {
            head: entry, user: this.#o.names.account(entry.username, entry.taken ? null : entry.userId), origin: originText(this.#o.texts, entry.origin),
            action: this.#action(entry, values), thing: entry.type === null ? null : this.#kind(entry.type), name: this.#thing(entry, values)?.name ?? null,
            changes: this.#lines(entry, values).map((line) => line()),
        };
    }

    #action({ action }: EntryHead, values: Fields | null): string {
        const steps = list(values?.['steps']).filter((step) => typeof step === 'string');
        return [...new Set(steps.length > 0 ? steps : [action])].map((step) => this.#o.texts.t(step)).join(', ');
    }

    *#lines(entry: EntryHead, values: Fields | null): Generator<Line, undefined> {
        if (values === null) yield () => sentence(this.#o.texts.t('The values were erased.'));
        else yield* this.#changes(entry, values);
    }

    #kind(type: string): string {
        return Object.hasOwn(THINGS, type) ? this.#o.texts.t(THINGS[type]!) : type;
    }

    #user({ userId, username, origin, keyName, taken }: EntryHead): string | null {
        if (keyName !== null) return keyName;
        if (userId === null && username === null) return origin === 'server' ? this.#o.texts.t('Server') : null;
        return this.#o.names.account(username, taken ? null : userId);
    }

    #thing({ type, entityId: id, taken }: EntryHead, values: Fields | null): ShownThing | null {
        const { names, texts: { t } } = this.#o;
        if (type === null || type === 'Server') return null;
        const kind = this.#kind(type), then = typeof values?.['name'] === 'string' ? values['name'] : null;
        if (type === 'AppSetting') {
            // Its key means the same in all data
            const key = then ?? (id === null || taken ? null : names.today(type, id));
            return key === null ? { kind, name: id === null ? null : `#${id}`, href: null } : { ...settingName(this.#o.texts, key), href: null };
        }
        // Such a name is a text of ours: the "unknown name" of a failed sign-in
        if (id === null) return { kind, name: type === 'User' && then !== null ? t(then) : then, href: null };
        // Only what it is called today: its entries hold no name of it (audit/tables.ts)
        if (type === 'ClientService') return { kind, name: this.#service(id, taken), href: taken ? null : names.page(type, id) };
        if (taken) return { kind, name: type === 'User' ? names.account(then) : then, href: null };
        const href = names.page(type, id), today = names.today(type, id);
        if (type === 'Client') return { kind: href === null ? null : kind, name: names.client(id), href };
        if (type === 'User') return { kind, name: names.account(then ?? names.everKnown(type, id), id) ?? `#${id}`, href };
        // What it was called then; a machine by what it is called now, as its entries hold only its number
        return { kind, name: this.#short((type === 'ClientMachine' ? today ?? then : then ?? today) || `#${id}`), href };
    }

    #service(id: number, taken: boolean): string {
        return this.#short((taken ? null : this.#o.names.today('ClientService', id)) ?? `#${id}`);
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
        const called = typeof values['name'] === 'string' ? values['name'] : null;
        // First what changed of the thing itself, then what belongs to it
        for (const row of rows) if (row['table'] === own) yield* this.#row(entry, row, called, secret);
        for (const row of rows) if (row['table'] !== own) yield* this.#row(entry, row, called, secret);
        if (unlinked > 0) yield () => sentence(tn(unlinked, '{0} checkout no longer points to it', '{0} checkouts no longer point to it'));
        if (erased !== null) yield () => sentence(tn(erased, 'The values of {0} entry were erased', 'The values of {0} entries were erased'));
        for (const [name, value] of Object.entries(events)) {
            if (isEmpty(value) || (Array.isArray(value) && value.length === 0)) continue;
            const said = entry.type === 'Server' ? aboutItself(entry.action, events, name, { t, time: (when) => this.#time(when), sum: (hash) => this.#sum(hash) }) : undefined;
            if (said === undefined) yield () => this.#fact(entry, name, value);
            else if (said !== null) yield () => ('sentence' in said ? sentence(said.sentence) : { field: said.field, old: null, now: said.now, told: `${said.field}: ${said.now}` });
        }
        for (const name of Object.keys(hidden)) yield () => sentence(t('{0} (the value is not kept)', this.#factName(name)));
    }

    #numbered(type: string, id: number): string | null {
        const { names } = this.#o;
        return (type === 'User' ? names.account(null, id) : names.today(type, id)) || null;
    }

    #factName(name: string): string {
        return Object.hasOwn(VALUES, name) ? this.#o.texts.t(VALUES[name]!) : name;
    }

    #fact(entry: EntryHead, name: string, value: unknown): Change {
        const { texts, names } = this.#o, { t } = texts;
        if (name === 'more' && Number.isSafeInteger(value)) return sentence(t('{0} more failed sign-ins', value as number));
        const word = (): string => {
            if (name === 'list') switch (value) {
                case 'inventory': return t('Inventory');
                case 'checkouts': return t('Checkouts');
                case 'jobs': return t('Jobs');
                case 'lost': return t('Lost Items');
                case 'written-off': return t('Written-Off Items');
                case 'serial-numbers': return t('Serial numbers');
                case 'software': return t('Software and licences');
                case 'audit': return t('Audit history');
                case 'client': return t('Checkouts of the client');
                case 'summary': return t('Summary');
            }
            if (name === 'show') switch (value) {
                case 'Out': return t('Out now');
                case 'All': return t('Everything');
                case 'WrittenOff': return t('Written off');
                case 'People': return t('With people');
                case 'ExpectedBack': return t('Expected back');
                case 'InCheck': return t('In check');
                case 'Prepared': return t('Prepared');
                case 'Installed': return t('Installed');
                case 'Returned': case 'Lost': case 'Used': case 'Reusable': return t(String(value));
            }
            // Of the report Software, whose words have small letters
            if (name === 'show' || name === 'kind') {
                const known = (name === 'show' ? shownChoices(t) : kindChoices(t)).find(([one]) => one === value);
                if (known !== undefined) return known[1];
            }
            if (name === 'change' && (value === 'saved' || value === 'removed')) return value === 'saved' ? t('Saved') : t('Removed');
            if (name === 'onlyOverdue' || name === 'onlyNumbered') return t('yes');
            if (name === 'condition' && (value === 'any' || value === 'none')) return value === 'any' ? t('With a condition') : t('Without a condition');
            if (name === 'service' && value === 'any') return t('With any entry');
            if (name === 'until' || name === 'from' || name === 'to') return this.#day(value);
            if (name === 'clientId' && Number.isSafeInteger(value)) return entry.taken ? `#${String(value)}` : names.client(value as number);
            // What the audit history itself was narrowed down to
            if (name === 'kind' && (KINDS as readonly unknown[]).includes(value)) return kindText(texts, value as Kind);
            if (name === 'origin') return originText(texts, String(value));
            if (name === 'user' && value === 'server') return t('Server');
            if (Object.hasOwn(NUMBERED, name) && Number.isSafeInteger(value)) return (entry.taken ? null : this.#numbered(NUMBERED[name]!, value as number)) ?? `#${String(value)}`;
            return this.#plain(value);
        };
        const field = this.#factName(name), now = word();
        return { field, old: null, now, told: `${field}: ${now}` };
    }

    /**
     * Which piece of the item a changed row was about, before each of its lines, when none of them says it. Only as the entry has it:
     * the piece can have another number today, and a loan another piece. Older entries do not say it, those about a piece only its Id, which could be read as a number.
     */
    #piece(row: Fields): string {
        const serial = row['piece'];
        return typeof serial === 'string' ? `S/N ${this.#short(serial)}, ` : row['table'] === 'ItemUnits' ? `${this.#o.texts.t('One piece')}, ` : '';
    }

    /**
     * The lines of a changed row, in the order of its columns in the list. called: the name of the entry. secret: of its values only
     * that they changed; the key of a setting is its name.
     */
    *#row(entry: EntryHead, row: Fields, called: string | null, secret: boolean): Generator<Line> {
        const { texts } = this.#o, { t } = texts, table = String(row['table']), listed = Object.hasOwn(TABLES, table) ? TABLES[table] : undefined;
        const columns: Readonly<Record<string, Column>> = listed !== undefined && 'columns' in listed ? listed.columns : {};
        const old = side(row, 'old'), now = side(row, 'new'), hidden = side(row, 'hidden');
        const isChange = 'old' in row && 'new' in row, isNamed = ['SerialNumber', 'UnitId'].some((name) => name in old || name in now);
        const piece = (): string => (isChange && !isNamed ? this.#piece(row) : '');
        const names = new Set([...Object.keys(columns), ...Object.keys(old), ...Object.keys(now), ...Object.keys(hidden)]);
        for (const name of names) {
            const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
            const label = typeof column === 'object' ? column.label : secretWord(table, name);
            // The name of the account is beside its Id
            if (label === null || label === undefined || (table === 'StockMovements' && 'new' in row && isRepeated(entry, name, now[name])) || (name === 'UserId' && (old['Username'] ?? now['Username']) !== undefined)) continue;
            if (name in hidden) {
                yield () => sentence(hidden[name] === 'set' ? t('{0} set (the value is not kept)', t(label)) : hidden[name] === 'removed' ? t('{0} removed (the value is not kept)', t(label))
                    : t('{0} changed (the value is not kept)', t(label)));
                continue;
            }
            const from = old[name], to = now[name];
            // The entry is named after it already
            if (isEmpty(from) && isEmpty(to) || (table === 'AppSettings' && name === 'Key' && (from ?? to) === called && (to ?? from) === called)) continue;
            // An emptied switch is as it is by default
            const isSwitch = table === 'AppSettings' && name === 'Value' && switchText(texts, called, null) !== null;
            const shown = (value: unknown): string | null => (isEmpty(value) && !(isSwitch && isChange) ? null : secret && name !== 'Key' ? '…'
                : (isSwitch ? switchText(texts, called, value) : null) ?? this.#value(entry, table, name, value));
            yield () => {
                const field = piece() + t(label), old = shown(from), next = shown(to);
                // A row that is new, or gone, says what it holds: "set to" and "removed" would read as a change of the item itself
                const told = !isChange && old === null ? `${field}: ${next}` : !isChange && next === null && !LINKS.has(`${table}.${name}`) ? t('{0}: was {1}', field, old!)
                    : old === null ? t('{0}: set to {1}', field, next!) : next === null ? t('{0}: {1} removed', field, old) : t('{0}: {1} → {2}', field, old, next);
                return { field, old, now: next, told };
            };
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
        if (name === 'Outcome' && typeof value === 'string' && Object.hasOwn(OUTCOMES, value)) return t(OUTCOMES[value]!);
        if (name === 'Pictograms' && typeof value === 'string') return this.#short(pictogramNames(value).map((each) => t(each)).join('; '));
        if (DAYS.has(name)) return this.#day(value);
        if (TIME.test(name)) return this.#time(value);
        if (name in NAMED || NUMBERS.has(name)) return `#${String(value)}`;
        if (id !== null && (name === 'ClientId' || name === 'InstalledForClientId')) return taken ? `#${id}` : names.client(id);
        if (id !== null && name === 'ServiceId') return this.#service(id, taken);
        if (id !== null && name === 'InventoryItemId') return (taken ? null : names.everKnown('InventoryItem', id)) || `#${id}`;
        if (id !== null && name === 'InstalledInClientMachineId') return (taken ? null : names.today('ClientMachine', id)) || `#${id}`;
        if (id !== null && (name === 'UserId' || name === 'CreatedByUserId')) return (taken ? null : names.account(null, id)) ?? `#${id}`;
        if (LOGINS.has(name) && typeof value === 'string') return names.account(value)!;
        return this.#plain(value);
    }

    #plain(value: unknown): string {
        if (Array.isArray(value)) return this.#short(value.map(String).join(', '));
        if (isObject(value)) return typeof value['cut'] === 'string' ? this.#cut(value['cut'], value) : this.#short(JSON.stringify(value));
        if (typeof value === 'number' && !Number.isInteger(value)) return new Intl.NumberFormat(this.#o.texts.lang, { useGrouping: false, maximumFractionDigits: 20 }).format(value);
        return this.#short(String(value));
    }

    /** The beginning of a text that was too long to keep, and what tells it from another one with the same beginning. */
    #cut(beginning: string, { length, sha256 }: Fields): string {
        if (!Number.isSafeInteger(length) || typeof sha256 !== 'string') return this.#short(`${beginning}…`);
        return `${this.#short(beginning).replace(/…$/, '')}… (${this.#o.texts.t('{0} characters, check value {1}', length as number, this.#sum(sha256))})`;
    }

    /** A check value: all of it for a file, else enough to compare it. */
    #sum(hash: string): string {
        return this.#o.plainTimes === true ? hash : shortSum(hash);
    }

    #day(value: unknown): string {
        const day = /^(\d{4}-(?:0[1-9]|1[0-2])-\d\d)/.exec(String(value))?.[1];
        return day === undefined ? this.#plain(value) : this.#o.plainTimes === true ? day : shortDate(this.#o.texts, day);
    }

    #time(value: unknown): string {
        const { texts, zone, zoneName, plainTimes } = this.#o;
        return timeText(texts, zone, zoneName, value, plainTimes) ?? this.#plain(value);
    }
}
