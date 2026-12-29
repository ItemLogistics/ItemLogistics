// What is agreed with the clients (#461, services.ts), read: the only place that reads ClientServices, but for the name of an entry in the audit
// history (modules/audit/names.ts). An entry whose client is gone counts as none, as an older release can leave one behind
// (db/v0005-client-services.ts), so every statement joins Clients, there too.
//
// Where an entry stands is not stored: it follows from its days and the day it is in the time zone of the site, which the caller says. The end
// is the last day it runs, and without one it runs until further notice.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { addDays } from '../lib/zone.ts';
import { displayName } from '../modules/dashboard/summary.ts';
import { isOn } from '../modules/registry.ts';
import { textOrNull } from './dto.ts';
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

/** The names that were used before, each once. */
export const usedNames = (db: Db): string[] => all(db, `SELECT DISTINCT "s"."Name" FROM ${FROM} ORDER BY "s"."Name"`).map((r) => String(r['Name']));

/** What each entry is called, by its Id; empty while the module is off. For an answer that names many: it reads them once. */
export const serviceNames = (db: Db): Map<number, string> => new Map(hasServices(db)
    ? all(db, `SELECT "s"."Id", "s"."Name" FROM ${FROM} -- any order`).map((r) => [int32(r['Id'], 'Id'), String(r['Name'])]) : []);

/** The entry of a record or of a kit that is out, for its JSON: nothing for one without an entry, and for an Id that leads to none. */
export const serviceJson = (db: Db): ((of: { readonly serviceId: number | null }) => { service?: { id: number; name: string } }) => {
    const names = serviceNames(db);
    return ({ serviceId: id }) => {
        const name = id === null ? undefined : names.get(id);
        return id === null || name === undefined ? {} : { service: { id, name } };
    };
};
