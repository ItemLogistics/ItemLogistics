// A checkout record as the bookings and the item status answer it (#65 step 10): the row as it is stored, and its JSON with
// the members of CheckoutRecordDto in their order.
import type { Row } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { int32 } from './items.ts';

/** A row of CheckoutRecords. The times are the stored texts (UTC, as EF writes them; efDate for a new one). */
export interface RecordRow {
    readonly id: number;
    readonly itemId: number;
    readonly checkedOutBy: string;
    readonly quantity: number;
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly isLost: boolean;
    readonly notes: string | null;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
    readonly writtenOffAt: string | null;
    readonly writtenOffBy: string | null;
    /** The kit checkout this record is a member of; not part of the JSON. */
    readonly kitCheckoutId: number | null;
    /** The numbered piece the record is about (#10), also one that was removed since; null: none is known. */
    readonly unit: RecordUnit | null;
    /** The machine its pieces are in (#11), or were when the record ended; not part of the JSON. */
    readonly installedIn: MachineRef | null;
    /** Whether they come back from a machine that is with a client; null: nobody was asked. */
    readonly comesBack: boolean | null;
    /** The client by Id for whom it was said that they come back; null: it was not, or nobody knows. */
    readonly installedFor: number | null;
    /** What was agreed with the client that the checkout belongs to (#461), by Id; it can lead nowhere (service-read.ts), and is not part of the JSON. */
    readonly serviceId: number | null;
}

export interface RecordUnit {
    readonly id: number;
    readonly serialNumber: string;
}

/** A machine: a numbered piece of the inventory (ItemUnits), or a client's (ClientMachines). */
export interface MachineRef {
    readonly kind: 'own' | 'client';
    readonly id: number;
}

/** The columns recordRow reads, for a SELECT from "CheckoutRecords" AS "r". */
export const RECORD_COLUMNS = '"r"."Id", "r"."InventoryItemId", "r"."CheckedOutBy", "r"."Quantity", "r"."CheckedOutAt", "r"."CheckedInAt", '
    + '"r"."IsLost", "r"."Notes", "r"."ClientId", "r"."JobNumber", "r"."WrittenOffAt", "r"."WrittenOffBy", "r"."KitCheckoutId", "r"."UnitId", '
    + '"r"."InstalledInUnitId", "r"."InstalledInClientMachineId", "r"."ComesBack", "r"."InstalledForClientId", "r"."ServiceId", '
    + '(SELECT "u"."SerialNumber" FROM "ItemUnits" AS "u" WHERE "u"."Id" = "r"."UnitId") AS "SerialNumber"';

/** A TEXT column that may be NULL. */
export const textOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** An int column that may be NULL. */
export const intOrNull = (value: unknown, what: string): number | null =>
    (value === null || value === undefined ? null : int32(value, what));

/** A bool column; NULL (only a kit has AllowPartial) is false. */
export const flag = (value: unknown): boolean => Number(value ?? 0) !== 0;

/** A DateOnly column as the API writes it: yyyy-MM-dd, without a time somebody stored behind it. */
export function dateOnly(value: unknown): string | null {
    const text = textOrNull(value);
    return text === null ? null : (text.match(/^\d{4}-\d\d-\d\d/)?.[0] ?? text);
}

/** The machine a row of CheckoutRecords points to; it can be gone. */
export function linkOf(r: Row): MachineRef | null {
    const own = intOrNull(r['InstalledInUnitId'], 'InstalledInUnitId'), client = intOrNull(r['InstalledInClientMachineId'], 'InstalledInClientMachineId');
    return own !== null ? { kind: 'own', id: own } : client !== null ? { kind: 'client', id: client } : null;
}

export function recordRow(r: Row): RecordRow {
    return {
        id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), checkedOutBy: String(r['CheckedOutBy']),
        quantity: int32(r['Quantity'], 'Quantity'), checkedOutAt: String(r['CheckedOutAt']), checkedInAt: textOrNull(r['CheckedInAt']),
        isLost: flag(r['IsLost']), notes: textOrNull(r['Notes']), clientId: intOrNull(r['ClientId'], 'ClientId'),
        jobNumber: textOrNull(r['JobNumber']), writtenOffAt: textOrNull(r['WrittenOffAt']), writtenOffBy: textOrNull(r['WrittenOffBy']),
        kitCheckoutId: intOrNull(r['KitCheckoutId'], 'KitCheckoutId'),
        unit: r['SerialNumber'] === null ? null : { id: int32(r['UnitId'], 'UnitId'), serialNumber: String(r['SerialNumber']) },
        installedIn: linkOf(r), comesBack: r['ComesBack'] === null ? null : flag(r['ComesBack']),
        installedFor: intOrNull(r['InstalledForClientId'], 'InstalledForClientId'), serviceId: intOrNull(r['ServiceId'], 'ServiceId'),
    };
}

/**
 * Whether what was written off was never lost (#455, write-off.ts): it left from check or from the shelf, and its record ended with that. What was
 * lost ended when it was marked so, before it was written off. Nobody had it, so it is in no list of checkouts and of people.
 */
export const isDirect = (r: Pick<RecordRow, 'checkedInAt' | 'writtenOffAt'>): boolean => r.writtenOffAt !== null && r.checkedInAt === r.writtenOffAt;

/** CheckoutRecordDto (CheckoutService.MapRecord). Only a record of a numbered piece has unit, at the end, and only one that was written off without being lost has direct. */
export function recordJson(record: RecordRow, itemName: string): Json {
    return {
        id: record.id, inventoryItemId: record.itemId, itemName, checkedOutBy: record.checkedOutBy, quantity: record.quantity,
        checkedOutAt: apiDate(record.checkedOutAt), checkedInAt: apiDate(record.checkedInAt), isLost: record.isLost, notes: record.notes,
        clientId: record.clientId, jobNumber: record.jobNumber, writtenOffAt: apiDate(record.writtenOffAt), writtenOffBy: record.writtenOffBy,
        ...(record.unit === null ? {} : { unit: { ...record.unit } }), ...(isDirect(record) ? { direct: true } : {}),
    };
}
