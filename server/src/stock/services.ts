// What is agreed with a client beside the hardware (#461), such as maintenance, software updates or a response time: added, changed and deleted
// by Admin and Manager. It is a contract and no stock: no counter, no push, no webhook and no line in the activity log; the audit history has it.
// An entry is of one client for good. A renewal is a new entry, so the same name can be there twice.
//
// An entry that a checkout belongs to is never deleted, also when that has ended (ServiceId). It gets an end instead. The entries of a client
// go with it (clients.ts), and ServiceId then leads nowhere, which counts as none (service-read.ts).
import { get, insert, int, run } from '../db/db.ts';
import { isDay } from '../lib/date-input.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { clientById } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { once } from './scan-requests.ts';
import { serviceById, type ClientService } from './service-read.ts';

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
