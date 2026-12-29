// What is agreed with a client beside the hardware (#461), such as maintenance, software updates or a response time: added, changed and deleted
// by Admin and Manager. It is a contract and no stock: no counter, no push, no webhook and no line in the activity log; the audit history has it.
// An entry is of one client for good. A renewal is a new entry, so the same name can be there twice.
//
// A checkout can belong to an entry of its client (ServiceId), which only shows and filters: a booking is never refused because of it (serviceFor), and what is
// out can be given another one or none (linkServices).
//
// An entry that a checkout belongs to is never deleted, also when that has ended (ServiceId). It gets an end instead. The entries of a client
// go with it (clients.ts), and ServiceId then leads nowhere, which counts as none (service-read.ts).
import { all, get, insert, int, run } from '../db/db.ts';
import { isDay } from '../lib/date-input.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { clientById } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { intOrNull } from './dto.ts';
import { once } from './scan-requests.ts';
import { hasServices, serviceById, type ClientService } from './service-read.ts';

export const NAME_MAX = 100, NUMBER_MAX = 50;

export interface ServiceInput {
    readonly name: string | null;
    readonly number: string | null;
    /** yyyy-MM-dd */
    readonly startsOn: string | null;
    readonly endsOn: string | null;
    readonly notes: string | null;
}

const textOf = (entered: string | null): string | null => (isBlank(entered) ? null : trimNet(entered!));

function dayOf({ t }: StockChange, entered: string | null): string | null {
    const day = textOf(entered);
    if (day !== null && !isDay(day)) throw new Refused(t('This is not a valid date.'));
    return day;
}

/** The fields as they are stored: Name, Number, StartsOn, EndsOn, Notes. */
function fieldsOf(change: StockChange, input: ServiceInput): [string, ...(string | null)[]] {
    const { t } = change, name = textOf(input.name), number = textOf(input.number);
    if (name === null) throw new Refused(t('Name is required.'));
    if (name.length > NAME_MAX) throw new Refused(t('The name can have at most {0} characters.', NAME_MAX));
    if (number !== null && number.length > NUMBER_MAX) throw new Refused(t('The number can have at most {0} characters.', NUMBER_MAX));
    const start = dayOf(change, input.startsOn), end = dayOf(change, input.endsOn);
    if (start !== null && end !== null && end < start) throw new Refused(t('The end is before the start.'));
    return [name, number, start, end, textOf(input.notes)];
}

function serviceOr({ db, t }: StockChange, id: number): ClientService {
    const service = serviceById(db, id);
    if (service === null) throw new Refused(t('This entry no longer exists.'));
    return service;
}

/** Deletes the entries whose client is gone, which an older release leaves behind. */
export function dropLeftServices(change: StockChange): void {
    run(change.db, 'DELETE FROM "ClientServices" WHERE NOT EXISTS (SELECT 1 FROM "Clients" AS "c" WHERE "c"."Id" = "ClientServices"."ClientId")');
}

/** The entry a checkout of this client gets: the one asked for while the module is on and it is of this client, also one that has ended; else none, and nobody is told. */
export function serviceFor({ db }: StockChange, clientId: number | null, serviceId: number | null | undefined): number | null {
    if (serviceId === null || serviceId === undefined || clientId === null || !hasServices(db)) return null;
    return serviceById(db, serviceId)?.client.id === clientId ? serviceId : null;
}

/** What a lost record belongs to once it is found: in a kit that is still out that of the kit, which may have got another one meanwhile. */
export function serviceOfFound({ db }: StockChange, { kitCheckoutId, serviceId }: { readonly kitCheckoutId: number | null; readonly serviceId: number | null }): number | null {
    const kit = kitCheckoutId === null ? undefined : get(db, 'SELECT "ServiceId" FROM "KitCheckouts" WHERE "Id" = ? AND "CheckedInAt" IS NULL AND "IsLost" = 0', int(kitCheckoutId));
    return kit === undefined ? serviceId : intOrNull(kit['ServiceId'], 'ServiceId');
}

/** So many checkouts get another entry at once. */
export const MOST_LINKED = 500;

/** An open checkout, or a kit that is out: one of the two is its Id, the other one null. */
export interface Linked {
    readonly recordId: number | null;
    readonly kitCheckoutId: number | null;
}

/** What is out and gets another entry: a kit with its open members, or a record alone. */
interface Out {
    readonly clientId: number | null;
    readonly kit: { readonly id: number; readonly serviceId: number | null } | null;
    readonly records: readonly { readonly id: number; readonly serviceId: number | null }[];
}

/** What a row names, which has to be out. A member of a kit that is out stands for the kit. */
function outOf({ db, t }: StockChange, { recordId, kitCheckoutId }: Linked): Out {
    if ((recordId === null) === (kitCheckoutId === null)) throw new Refused(t('The request is not valid.'));
    const read = (table: 'CheckoutRecords' | 'KitCheckouts', id: number) => {
        const row = get(db, `SELECT * FROM "${table}" WHERE "Id" = ?`, int(id));
        return row === undefined ? null : { row, id, isOpen: row['CheckedInAt'] === null && Number(row['IsLost']) === 0, clientId: intOrNull(row['ClientId'], 'ClientId'), serviceId: intOrNull(row['ServiceId'], 'ServiceId') };
    };
    const record = recordId === null ? null : read('CheckoutRecords', recordId), itsKit = record === null ? kitCheckoutId : intOrNull(record.row['KitCheckoutId'], 'KitCheckoutId');
    const kit = itsKit === null ? null : read('KitCheckouts', itsKit), named = record ?? kit;
    if (named === null) throw new Refused(t('Checkout record not found.'));
    if (!named.isOpen) throw new Refused(Number(named.row['IsLost']) === 0 ? t('This item is already checked in.') : t('This item is already marked lost.'));
    if (kit === null || !kit.isOpen) return { clientId: named.clientId, kit: null, records: [{ id: named.id, serviceId: named.serviceId }] };
    const members = all(db, 'SELECT "Id", "ServiceId" FROM "CheckoutRecords" WHERE "KitCheckoutId" = ? AND "CheckedInAt" IS NULL AND "IsLost" = 0 ORDER BY "Id"', int(kit.id));
    return { clientId: kit.clientId, kit, records: members.map((r) => ({ id: Number(r['Id']), serviceId: intOrNull(r['ServiceId'], 'ServiceId') })) };
}

/**
 * What is out belongs to this entry from now on, or with null to none: all of it, or nothing when one is refused. It is no booking of stock, so
 * nothing else of a checkout changes and nobody is told. Only what is with a client can belong to an entry, which rules out what is in check,
 * installed or set aside.
 */
export function linkServices(change: StockChange, serviceId: number | null, rows: readonly Linked[]): void {
    const { db, t } = change, service = serviceId === null ? null : serviceOr(change, serviceId);
    if (rows.length > MOST_LINKED) throw new Refused(t('At most {0} lines can be booked at once.', MOST_LINKED));
    if (rows.length === 0) throw new Refused(t('The request is not valid.'));
    const out = rows.map((row) => outOf(change, row)), client = service?.client.id ?? out[0]!.clientId;
    for (const { clientId } of out) {
        if (clientId === null) throw new Refused(t('This checkout has no client.'));
        if (clientId !== client) throw new Refused(service === null ? t('The request is not valid.') : t('This entry belongs to another client.'));
    }
    const id = serviceId === null ? null : int(serviceId);
    for (const { kit, records } of out) {
        if (kit !== null && kit.serviceId !== serviceId) run(db, 'UPDATE "KitCheckouts" SET "ServiceId" = ? WHERE "Id" = ?', id, int(kit.id));
        for (const record of records) if (record.serviceId !== serviceId) run(db, 'UPDATE "CheckoutRecords" SET "ServiceId" = ? WHERE "Id" = ?', id, int(record.id));
    }
}

/** requestId: the same one again adds nothing and gives the entry it added; null: it is not sent again. */
export function addService(change: StockChange, requestId: string | null, { clientId, ...input }: ServiceInput & { readonly clientId: number | null }): ClientService {
    const { db, t } = change;
    const add = (): { id: number } => {
        if (clientId === null) throw new Refused(t('Choose a client.'));
        const client = clientById(db, clientId), fields = fieldsOf(change, input);
        if (client === null) throw new Refused(t('Client not found.'));
        dropLeftServices(change);
        return { id: insert(db, `INSERT INTO "ClientServices" ("ClientId", "Name", "Number", "StartsOn", "EndsOn", "Notes", "CreatedAt", "UpdatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, int(client.id), ...fields, change.at, change.at) };
    };
    return serviceOr(change, (requestId === null ? add() : once(change, requestId, 'service', add)).id);
}

/** Everything but its client can change. */
export function changeService(change: StockChange, id: number, input: ServiceInput): ClientService {
    const { db } = change, before = serviceOr(change, id), fields = fieldsOf(change, input);
    if ([before.name, before.number, before.startsOn, before.endsOn, before.notes].every((field, i) => field === fields[i])) return before;
    dropLeftServices(change);
    run(db, 'UPDATE "ClientServices" SET "Name" = ?, "Number" = ?, "StartsOn" = ?, "EndsOn" = ?, "Notes" = ?, "UpdatedAt" = ? WHERE "Id" = ?', ...fields, change.at, int(id));
    return serviceOr(change, id);
}

/** Refused while a checkout or a kit that was handed out names it, open or ended. */
export function deleteService(change: StockChange, id: number): void {
    const { db, t } = change;
    serviceOr(change, id);
    if (get(db, 'SELECT 1 FROM "CheckoutRecords" WHERE "ServiceId" = ? UNION ALL SELECT 1 FROM "KitCheckouts" WHERE "ServiceId" = ? LIMIT 1', int(id), int(id)) !== undefined)
        throw new Refused(t('Checkouts belong to this entry, so it cannot be deleted. Give it an end date instead.'));
    dropLeftServices(change);
    run(db, 'DELETE FROM "ClientServices" WHERE "Id" = ?', int(id));
}
