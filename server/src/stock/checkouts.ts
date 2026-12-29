// The checkout records for the reports (#65 step 9, read only), in the orders CheckoutRepository read them in, and what
// a record stands for: out, in check (#9, check-places.ts), set aside in a prepared order (#454), installed in a machine (#11, machines.ts), returned, lost or written off. Records of the same time keep the order of their Ids; no
// tie-break is added. Every read but a single client's goes in pages by Id, with the event loop free between them.
import { all, int, type Db, type Row } from '../db/db.ts';
import { descending } from '../lib/collate.ts';
import { sortInTurns } from '../lib/event-loop.ts';
import { efBound, efTicks, type DayRange } from '../lib/zone.ts';
import { MARK_COLUMNS, markJoin, orderIn, type OrderRef } from './check-places.ts';
import { linkOf, type MachineRef } from './dto.ts';
import { int32, pagedRows } from './items.ts';
import { conditionOf, PART_LOG, type Condition } from './units.ts';

export interface CheckoutRecord {
    readonly id: number;
    readonly itemId: number;
    readonly checkedOutBy: string;
    readonly quantity: number;
    /** The times as stored (EF's text, UTC) */
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly lost: boolean;
    readonly notes: string | null;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
    readonly writtenOffAt: string | null;
    readonly writtenOffBy: string | null;
    readonly kitCheckoutId: number | null;
    /** In check, or it was: place is the name of the check place, null when that is gone. order: only while it is set aside in one (#454), without a place. */
    readonly check: { readonly place: string | null; readonly order?: OrderRef } | null;
    /** The machine its pieces are in (#11), or were when the record ended. */
    readonly installedIn: MachineRef | null;
    /** What was said about it when it went in; whether it counts now says comesBack in machines.ts. */
    readonly comesBack: boolean | null;
    /** The client it was given for. */
    readonly installedFor: number | null;
    /** Whether it is about a part in a machine, also when that was deleted since, which takes installedIn along: checkedOutBy is the machine then. */
    readonly inMachine: boolean;
    /** The serial number of the piece it is about (#10), also of one that was removed since; null: none is known. */
    readonly serial: string | null;
    /** The shelf that piece has of its own, by name; null: it belongs where its item is. */
    readonly shelf: string | null;
    /** The Id of that piece */
    readonly unitId: number | null;
    /** Its additional number (#457), which is shown only while that module is on. */
    readonly asset: string | null;
    /** The condition of that piece (#455), null without one */
    readonly condition: Condition | null;
    /** What was agreed with the client that it belongs to (#461), by Id; it can lead nowhere. */
    readonly serviceId: number | null;
}

/** Where a checkout stands, the untranslated text. */
export type Standing = 'Checked out' | 'In check' | 'Prepared' | 'Installed' | 'Returned' | 'Lost' | 'Written off' | 'Used';

export const textColumn = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
export const idColumn = (value: unknown, what: string): number | null => (value === null || value === undefined ? null : int32(value, what));

function record(r: Row): CheckoutRecord {
    const order = r['Marked'] === null ? null : orderIn(r);
    return {
        id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), checkedOutBy: String(r['CheckedOutBy']),
        quantity: int32(r['Quantity'], 'Quantity'), checkedOutAt: String(r['CheckedOutAt']), checkedInAt: textColumn(r['CheckedInAt']),
        lost: Boolean(r['IsLost']), notes: textColumn(r['Notes']), clientId: idColumn(r['ClientId'], 'ClientId'),
        jobNumber: textColumn(r['JobNumber']), writtenOffAt: textColumn(r['WrittenOffAt']), writtenOffBy: textColumn(r['WrittenOffBy']),
        kitCheckoutId: idColumn(r['KitCheckoutId'], 'KitCheckoutId'),
        check: r['Marked'] === null ? null : { place: textColumn(r['CheckName']), ...(order === null ? {} : { order }) }, installedIn: linkOf(r), comesBack: r['ComesBack'] === null ? null : Boolean(r['ComesBack']), installedFor: idColumn(r['InstalledForClientId'], 'InstalledForClientId'), inMachine: Boolean(r['InMachine']),
        serial: textColumn(r['SerialNumber']), shelf: textColumn(r['OwnShelf']), unitId: idColumn(r['UnitId'], 'UnitId'), asset: textColumn(r['AssetNumber']), condition: conditionOf(r),
        serviceId: idColumn(r['ServiceId'], 'ServiceId'),
    };
}

// Something of the item went into a machine when this record began, as reopen.ts asks the activity log too. Nothing in a machine can be deleted with it, so
// only what ended is looked up
const IN_MACHINE = `CASE WHEN "i"."InstalledInUnitId" IS NOT NULL OR "i"."InstalledInClientMachineId" IS NOT NULL THEN 1 WHEN "i"."CheckedInAt" IS NULL THEN 0
    WHEN EXISTS (SELECT 1 FROM "ActivityLogs" AS "a" WHERE "a"."Timestamp" = "i"."CheckedOutAt" AND "a"."Action" = '${PART_LOG.in}'
        AND "a"."EntityType" = 'InventoryItem' AND "a"."EntityId" = "i"."InventoryItemId") THEN 1 ELSE 0 END`;
const SELECT = `SELECT "i".*, "u"."SerialNumber", "u"."AssetNumber", "s"."Name" AS "OwnShelf", "n"."Id" AS "ConditionId", "n"."Name" AS "Condition", "n"."Color" AS "ConditionColor", ${IN_MACHINE} AS "InMachine", ${MARK_COLUMNS} FROM "CheckoutRecords" AS "i"
    LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "i"."UnitId" LEFT JOIN "Locations" AS "s" ON "s"."Id" = "u"."LocationId" LEFT JOIN "Conditions" AS "n" ON "n"."Id" = "u"."ConditionId" ${markJoin('i')}`;

async function byId(db: Db, where = '', ...params: string[]): Promise<CheckoutRecord[]> {
    const records: CheckoutRecord[] = [];
    await pagedRows(db, `${SELECT} WHERE "i"."Id" > ?${where} ORDER BY "i"."Id" LIMIT ?`, (r) => void records.push(record(r)), ...params);
    return records;
}

/** SQL: what was written off without being lost (isDirect in dto.ts), a record nobody had. record: the alias of the table. */
export const directSql = (record: string): string => `("${record}"."WrittenOffAt" IS NOT NULL AND "${record}"."CheckedInAt" IS NOT NULL AND "${record}"."CheckedInAt" = "${record}"."WrittenOffAt")`;
/** Every record of a checkout, by Id: not what was written off without ever being one. */
export const allCheckouts = (db: Db): Promise<CheckoutRecord[]> => byId(db, ` AND NOT ${directSql('i')}`);
/** Every record with a job number, by Id. */
export const jobCheckouts = (db: Db): Promise<CheckoutRecord[]> => byId(db, ' AND "i"."JobNumber" IS NOT NULL');
/** What is out, the newest first (ORDER BY "CheckedOutAt" DESC, sorted here so that the read goes in pages). */
export const activeCheckouts = async (db: Db): Promise<CheckoutRecord[]> =>
    sortInTurns(await byId(db, ' AND "i"."CheckedInAt" IS NULL AND "i"."IsLost" = 0'), (a, b) => descending(a.checkedOutAt, b.checkedOutAt));
/** What is out, in check, installed or lost with a serial number, by Id: at most one record of each piece. */
export const pieceCheckouts = (db: Db): Promise<CheckoutRecord[]> =>
    byId(db, ' AND "i"."UnitId" IS NOT NULL AND ("i"."CheckedInAt" IS NULL OR "i"."IsLost" <> 0)');
/** What is in a machine (#11) or was lost there, by Id. */
export const installedCheckouts = (db: Db): Promise<CheckoutRecord[]> =>
    byId(db, ' AND ("i"."InstalledInUnitId" IS NOT NULL OR "i"."InstalledInClientMachineId" IS NOT NULL) AND ("i"."CheckedInAt" IS NULL OR "i"."IsLost" <> 0)');
/** A client's records, the newest first; a part in a machine is none of them, also while that machine is with the client. */
export const clientCheckouts = (db: Db, client: number): CheckoutRecord[] =>
    all(db, `${SELECT} WHERE "i"."ClientId" = ? ORDER BY "i"."CheckedOutAt" DESC, "i"."Id"`, int(client)).map(record);
/** What is lost, the newest by the time it was marked first; a piece written off is no longer lost. */
export const lostCheckouts = async (db: Db): Promise<CheckoutRecord[]> =>
    sortInTurns(await byId(db, ' AND "i"."IsLost" <> 0'), (a, b) => descending(a.checkedInAt ?? '', b.checkedInAt ?? ''));
/** What was written off in the time span, the newest first. */
export const writtenOffCheckouts = async (db: Db, { start, end }: DayRange): Promise<CheckoutRecord[]> =>
    sortInTurns(await byId(db, ' AND "i"."WrittenOffAt" >= ? AND "i"."WrittenOffAt" <= ?', efBound(start), efBound(end)),
        (a, b) => descending(a.writtenOffAt!, b.writtenOffAt!));

export const standing = (r: Pick<CheckoutRecord, 'writtenOffAt' | 'lost' | 'checkedInAt' | 'check' | 'installedIn'>): Standing =>
    r.writtenOffAt !== null ? 'Written off' : r.lost ? 'Lost' : r.checkedInAt !== null ? 'Returned' : r.check !== null ? (r.check.order === undefined ? 'In check' : 'Prepared')
        : r.installedIn !== null ? 'Installed' : 'Checked out';

/** Of a record with a machine: whether its pieces are still in there; the lost ones too, as they are listed in there. */
export const isInside = (state: Standing): boolean => state === 'Installed' || state === 'Lost';

/** When it came back, was marked lost or written off; null while it is out. */
export const endedAt = (r: Pick<CheckoutRecord, 'writtenOffAt' | 'checkedInAt'>): string | null => r.writtenOffAt ?? r.checkedInAt;

const TICKS_PER_DAY = 864_000_000_000n;
/** How long it was out, up to now while it is, in ticks. */
export const timeOut = (r: Pick<CheckoutRecord, 'checkedInAt' | 'checkedOutAt'>, now: bigint): bigint =>
    (r.checkedInAt === null ? now : efTicks(r.checkedInAt)) - efTicks(r.checkedOutAt);
/** The whole days of it, cut toward 0. */
export const daysOut = (r: Pick<CheckoutRecord, 'checkedInAt' | 'checkedOutAt'>, now: bigint): number => Number(timeOut(r, now) / TICKS_PER_DAY);
