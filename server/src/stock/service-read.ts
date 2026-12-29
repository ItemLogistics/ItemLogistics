// What is agreed with the clients (#461, services.ts), read: the only place that reads ClientServices, but for the name of an entry in the audit
// history (modules/audit/names.ts). An entry whose client is gone counts as none, as an older release can leave one behind
// (db/v0005-client-services.ts), so every statement joins Clients, there too.
//
// Where an entry stands is not stored: it follows from its days and the day it is in the time zone of the site, which the caller says. The end
// is the last day it runs, and without one it runs until further notice.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { moment } from '../lib/ef-date.ts';
import { addDays } from '../lib/zone.ts';
import { displayName } from '../modules/dashboard/summary.ts';
import { isOn } from '../modules/registry.ts';
import { directSql } from './checkouts.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { int32 } from './items.ts';

/** So many days before its end an entry ends soon. */
export const SOON_DAYS = 30;

export interface ClientService {
    readonly id: number;
    readonly client: { readonly id: number; readonly name: string };
    readonly name: string;
    readonly number: string | null;
    /** yyyy-MM-dd */
    readonly startsOn: string | null;
    readonly endsOn: string | null;
    readonly notes: string | null;
}

export type ServiceState = 'planned' | 'active' | 'soon' | 'ended';

/** Whether the module is on. While it is off the entries stay in the database, and nothing shows them. */
export const hasServices = (db: Db): boolean => isOn(db, 'services');

/** Where an entry stands on a day (yyyy-MM-dd). */
export function serviceState({ startsOn, endsOn }: Pick<ClientService, 'startsOn' | 'endsOn'>, today: string): ServiceState {
    if (endsOn !== null && endsOn < today) return 'ended';
    if (startsOn !== null && startsOn > today) return 'planned';
    return endsOn !== null && endsOn <= addDays(today, SOON_DAYS) ? 'soon' : 'active';
}

const FROM = '"ClientServices" AS "s" INNER JOIN "Clients" AS "c" ON "c"."Id" = "s"."ClientId"';
const COLUMNS = '"s"."Id", "s"."ClientId", "s"."Name", "s"."Number", "s"."StartsOn", "s"."EndsOn", "s"."Notes", "c"."FirstName", "c"."LastName"';
// The earliest end first and none last, then as the list of the clients is sorted
const ORDER = '"s"."EndsOn" NULLS LAST, "c"."LastName" NULLS FIRST, "c"."FirstName", "c"."Id", "s"."Name", "s"."Id"';

const listed = (r: Row): ClientService => ({
    id: int32(r['Id'], 'Id'), client: { id: int32(r['ClientId'], 'ClientId'), name: displayName(String(r['FirstName']), textOrNull(r['LastName'])) },
    name: String(r['Name']), number: textOrNull(r['Number']), startsOn: textOrNull(r['StartsOn']), endsOn: textOrNull(r['EndsOn']), notes: textOrNull(r['Notes']),
});

/** null: there is none. */
export function serviceById(db: Db, id: number): ClientService | null {
    const row = get(db, `SELECT ${COLUMNS} FROM ${FROM} WHERE "s"."Id" = ?`, int(id));
    return row === undefined ? null : listed(row);
}

/** Every entry, or those of one client. */
export const listServices = (db: Db, client: number | null = null): ClientService[] => (client === null
    ? all(db, `SELECT ${COLUMNS} FROM ${FROM} ORDER BY ${ORDER}`) : all(db, `SELECT ${COLUMNS} FROM ${FROM} WHERE "s"."ClientId" = ? ORDER BY ${ORDER}`, int(client))).map(listed);

export const anyService = (db: Db): boolean => get(db, `SELECT 1 FROM ${FROM} LIMIT 1`) !== undefined;

/** Whether pages and files that are about more than the entries show something of them: not while the module is off or there is none. */
export const showsServices = (db: Db): boolean => hasServices(db) && anyService(db);

/**
 * The entries with a checkout in the report Checked Out (allCheckouts), open or ended, by their Ids; one: only this entry is asked for. A kit has no
 * line there but those of its members, so an entry that only a kit of consumables names is none of them.
 */
export function reportedServices(db: Db, one: number | null = null): Set<number> {
    return new Set((one === null
        ? all(db, `SELECT DISTINCT "r"."ServiceId" FROM "CheckoutRecords" AS "r" WHERE "r"."ServiceId" IS NOT NULL AND NOT ${directSql('r')} -- any order`)
        : all(db, `SELECT DISTINCT "r"."ServiceId" FROM "CheckoutRecords" AS "r" WHERE "r"."ServiceId" = ? AND NOT ${directSql('r')} -- any order`, int(one))).map((r) => int32(r['ServiceId'], 'ServiceId')));
}

/** The names that were used before, each once. */
export const usedNames = (db: Db): string[] => all(db, `SELECT DISTINCT "s"."Name" FROM ${FROM} ORDER BY "s"."Name"`).map((r) => String(r['Name']));

/** What each entry is called, by its Id; empty while the module is off. For an answer that names many: it reads them once. */
export const serviceNames = (db: Db): Map<number, string> => new Map(hasServices(db)
    ? all(db, `SELECT "s"."Id", "s"."Name" FROM ${FROM} -- any order`).map((r) => [int32(r['Id'], 'Id'), String(r['Name'])]) : []);

/** What a checkout belongs to, as the answers and the pages have it. */
export interface ServiceName { readonly service?: { readonly id: number; readonly name: string } }
export type ServiceOf = (of: { readonly serviceId: number | null }) => ServiceName;

/** The entry of a record or of a kit that is out, for its JSON: nothing for one without an entry, and for an Id that leads to none. The first with an Id reads them all. */
export const serviceJson = (db: Db): ServiceOf => {
    let names: Map<number, string> | null = null;
    return ({ serviceId: id }) => {
        const name = id === null ? undefined : (names ??= serviceNames(db)).get(id);
        return id === null || name === undefined ? {} : { service: { id, name } };
    };
};

/** Whether an open checkout can get an entry: its client has one. The first with a client reads them all. */
export const assignJson = (db: Db): ((of: { readonly clientId: number | null }) => { mayAssign?: true }) => {
    let clients: Set<number> | null = null;
    const read = (): Set<number> => new Set(hasServices(db) ? all(db, `SELECT DISTINCT "s"."ClientId" FROM ${FROM} -- any order`).map((r) => int32(r['ClientId'], 'ClientId')) : []);
    return ({ clientId }) => (clientId !== null && (clients ??= read()).has(clientId) ? { mayAssign: true } : {});
};

/** A checkout, or a kit that is out with all its members: one of recordId and kitCheckoutId is its Id, the other one null. */
export interface OutLine {
    readonly recordId: number | null;
    readonly kitCheckoutId: number | null;
    /** The item or the kit */
    readonly itemId: number;
    /** null: its row is gone */
    readonly name: string | null;
    readonly serial: string | null;
    readonly quantity: number;
    readonly checkedOutBy: string;
    /** As stored (UTC) */
    readonly checkedOutAt: string;
    readonly serviceId: number | null;
}

const outLine = (r: Row): OutLine => ({
    recordId: intOrNull(r['RecordId'], 'RecordId'), kitCheckoutId: intOrNull(r['KitId'], 'KitId'), itemId: int32(r['ItemId'], 'ItemId'), name: textOrNull(r['Name']), serial: textOrNull(r['SerialNumber']),
    quantity: int32(r['Quantity'], 'Quantity'), checkedOutBy: String(r['CheckedOutBy']), checkedOutAt: String(r['CheckedOutAt']), serviceId: intOrNull(r['ServiceId'], 'ServiceId'),
});
/** The first that went out first. */
const byTime = (rows: readonly Row[]): OutLine[] => rows.map(outLine).map((line) => ({ line, key: moment(line.checkedOutAt).key }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(({ line }) => line);

const RECORDS = `SELECT "x"."Id" AS "RecordId", NULL AS "KitId", "x"."InventoryItemId" AS "ItemId", "i"."Name", "u"."SerialNumber", "x"."Quantity", "x"."CheckedOutBy", "x"."CheckedOutAt", "x"."ServiceId"
    FROM "CheckoutRecords" AS "x" LEFT JOIN "InventoryItems" AS "i" ON "i"."Id" = "x"."InventoryItemId" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "x"."UnitId"`;
const KITS = `SELECT NULL AS "RecordId", "x"."Id" AS "KitId", "x"."KitItemId" AS "ItemId", "i"."Name", NULL AS "SerialNumber", "x"."Quantity", "x"."CheckedOutBy", "x"."CheckedOutAt", "x"."ServiceId"
    FROM "KitCheckouts" AS "x" LEFT JOIN "InventoryItems" AS "i" ON "i"."Id" = "x"."KitItemId"`;
const OPEN = '"x"."CheckedInAt" IS NULL AND "x"."IsLost" = 0';

/** What is out where the condition is true of "x", a record or a kit: a member of a kit that is out is no line of its own. */
const openLines = (db: Db, where: string, ...params: bigint[]): OutLine[] => byTime([
    ...all(db, `${RECORDS} WHERE ${OPEN} AND ${where} AND NOT EXISTS (SELECT 1 FROM "KitCheckouts" AS "k" WHERE "k"."Id" = "x"."KitCheckoutId" AND "k"."CheckedInAt" IS NULL AND "k"."IsLost" = 0)
        ORDER BY "x"."Id"`, ...params),
    ...all(db, `${KITS} WHERE ${OPEN} AND ${where} ORDER BY "x"."Id"`, ...params)]);

/** What is out under an entry, or under any, and what was lost there. What is lost counts as ended, so it is asked for on its own; what was written off is in neither. */
export function outUnder(db: Db, service: number | null = null): { readonly open: OutLine[]; readonly lost: OutLine[] } {
    const [where, params] = service === null ? ['"x"."ServiceId" IS NOT NULL', []] : ['"x"."ServiceId" = ?', [int(service)]] as const;
    return { open: openLines(db, where, ...params), lost: byTime(all(db, `${RECORDS} WHERE "x"."IsLost" <> 0 AND ${where} ORDER BY "x"."Id"`, ...params)) };
}

/** How much is out and how much was lost under each entry, by its Id. */
export function countsUnder(db: Db): Map<number, { readonly open: number; readonly lost: number }> {
    const { open, lost } = outUnder(db), counts = new Map<number, { open: number; lost: number }>();
    for (const [what, lines] of [['open', open], ['lost', lost]] as const) for (const { serviceId } of lines) {
        const count = counts.get(serviceId!) ?? { open: 0, lost: 0 };
        count[what]++;
        counts.set(serviceId!, count);
    }
    return counts;
}

/** What is out with the client of an entry and is not under it. */
export const outBeside = (db: Db, { id, client }: Pick<ClientService, 'id' | 'client'>): OutLine[] =>
    openLines(db, '"x"."ClientId" = ? AND ("x"."ServiceId" IS NULL OR "x"."ServiceId" <> ?)', int(client.id), int(id));
