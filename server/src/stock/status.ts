// The status of one item (#65 step 10b, read only), as CheckoutService.GetItemStatusAsync built it for the item window,
// the scan window and the Terminal: the item with its counts, its open and lost checkouts, a kit's lines and the kits
// that are out, and its maintenance. The members and their order are those of ItemStatusDto. Only while something of it is in
// check (#9) there is inCheck, the number of those pieces, and in each such record check, where it is. What is set aside in a prepared
// order (#454) is not in inCheck but in prepared, and its check has order; setAside says it for a consumable, by order. The same for what is in
// a machine (#11): installed, the number of those pieces, and in each such record, also a lost one, its machine. Only an item
// with numbered pieces (#10) has serials, how many they are and what is there without a number, and only the status asked for
// one has unit.
// The unit of an open or lost record has removed: true when its number was removed since: such a record counts as one without a number.
// A checkout or a kit that belongs to a contract of its client (#461) has service, and an open one mayAssign: true while that client has any.
// The open record of a piece whose seal was opened while it was away (#460) has mustCheck: true, as its return leads to a check place.
// Only when its place is inside another one (#23) there is locationIn, the names of the places above, the nearest first; the
// place of a piece (unit) and that of a record in check have it in the same way.
import { all, get, int, type Db } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import { colorOrNone } from '../lib/color.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { marksOf, type Mark } from './check-places.ts';
import { dateOnly, flag, intOrNull, RECORD_COLUMNS, recordRow, textOrNull, type RecordRow } from './dto.ts';
import { availableOf, byCulture, itemById, type StockItem } from './item-row.ts';
import { int32, isLowStock, KIT, REUSABLE, type ItemType } from './items.ts';
import { machinesLater } from './machines.ts';
import { nextDueDate } from './maintenance-due.ts';
import { consumableIn } from './order-lines.ts';
import { locationIn, placesAbove } from './place-tree.ts';
import { returnsJsonOf } from './seal-json.ts';
import { assignJson, serviceJson, type ServiceOf } from './service-read.ts';
import type { Asking } from './software-read.ts';
import { markedJson, unitJson } from './unit-status.ts';
import { pieceCounts, unitsOf } from './units.ts';

/** How itemType is written: its number, or its name as the item window reads it. */
export type TypeAs = 'number' | 'name';
const TYPE_NAMES = ['Consumable', 'Reusable', 'Kit'] as const;
export const typeJson = (type: ItemType, as: TypeAs): Json => (as === 'name' ? TYPE_NAMES[type] : type);

/** The item's checkout records that match, in the given order, equal times by Id. */
const records = (db: Db, item: StockItem, where: string, order: string): RecordRow[] =>
    all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = ? AND ${where} ORDER BY ${order}, "r"."Id"`, int(item.id))
        .map(recordRow);

/** KitComponentDto: the kit's lines by the name of the member. */
export const kitLines = (kit: StockItem, as: TypeAs): Json[] =>
    [...kit.members].sort((a, b) => byCulture(a.item.name, b.item.name)).map((m) => ({
        componentItemId: m.item.id, name: m.item.name, sku: m.item.sku, itemType: typeJson(m.item.type, as), perKitQuantity: m.perKit,
        availableQuantity: m.available,
    }));

/** KitCheckoutDto: the checkouts of this kit that are out, newest first, then by Id. */
const kitsOut = (db: Db, kit: number, service: ServiceOf, assign: ReturnType<typeof assignJson>): Json[] =>
    all(db, `SELECT "k"."Id", "k"."KitItemId", "k"."CheckedOutBy", "k"."Quantity", "k"."CheckedOutAt", "k"."CheckedInAt", "k"."IsLost", "k"."Notes",
            "k"."ClientId", "k"."JobNumber", "k"."ServiceId"
        FROM "KitCheckouts" AS "k" WHERE "k"."KitItemId" = ? AND "k"."CheckedInAt" IS NULL AND "k"."IsLost" = 0 ORDER BY "k"."CheckedOutAt" DESC, "k"."Id"`, int(kit))
        .map((r) => [r, { clientId: intOrNull(r['ClientId'], 'ClientId'), serviceId: intOrNull(r['ServiceId'], 'ServiceId') }] as const)
        .map(([r, whose]) => ({
            id: int32(r['Id'], 'Id'), kitItemId: int32(r['KitItemId'], 'KitItemId'), checkedOutBy: String(r['CheckedOutBy']),
            quantity: int32(r['Quantity'], 'Quantity'), checkedOutAt: apiDate(r['CheckedOutAt']), checkedInAt: apiDate(r['CheckedInAt']),
            isLost: flag(r['IsLost']), notes: textOrNull(r['Notes']), clientId: whose.clientId, jobNumber: textOrNull(r['JobNumber']),
            ...service(whose), ...assign(whose),
        }));

/** What of an item is set aside in prepared orders: how many pieces, and of a consumable how much in each. Neither is there without any. */
export const asideJson = (prepared: number, setAside: ReturnType<typeof consumableIn>): { readonly [name: string]: Json } => ({
    ...(prepared === 0 ? {} : { prepared }),
    ...(setAside.length === 0 ? {} : { setAside: setAside.map(({ order, quantity }) => ({ order: { ...order }, quantity })) }),
});

function dueDate(db: Db, item: number): string | null {
    const r = get(db, 'SELECT "m"."LastMaintainedDate", "m"."IntervalValue", "m"."IntervalUnit" FROM "MaintenanceSchedules" AS "m" WHERE "m"."InventoryItemId" = ? LIMIT 1', int(item));
    return r === undefined ? null
        : nextDueDate(dateOnly(r['LastMaintainedDate']), int32(r['IntervalValue'], 'IntervalValue'), int32(r['IntervalUnit'], 'IntervalUnit'));
}

/**
 * ItemStatusDto of the item with this Id; null when there is none. Call it inside one read transaction. unitId: one of its
 * numbered pieces is asked for as well; null also when the item has none with this Id. asking: for whom the software on it is named (#459).
 */
export function itemStatus(db: Db, id: number, as: TypeAs = 'number', unitId: number | null = null, asking?: Asking): Json {
    const item = itemById(db, id);
    if (item === null) return null;
    const above = placesAbove(db), where = machinesLater(db), service = serviceJson(db), assign = assignJson(db);
    const unit = unitId === null ? null : unitJson(db, item, unitId, above, where, service, asking);
    if (unitId !== null && unit === null) return null;
    const available = availableOf(item);
    const reusable = item.type === REUSABLE, kit = item.type === KIT;
    const marks = reusable ? marksOf(db, id) : new Map<number, Mark>();
    const asJson = (record: RecordRow): Json => markedJson(record, item, marks, above, where, service);
    const active = reusable ? records(db, item, '"r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0', '"r"."CheckedOutAt" DESC') : [];
    const lost = reusable ? records(db, item, '"r"."IsLost" <> 0', '"r"."CheckedInAt" DESC NULLS LAST') : [];
    const removed = new Set([...active, ...lost].some((r) => r.unit !== null) ? unitsOf(db, id).filter((piece) => piece.retired).map((piece) => piece.id) : []);
    const statusJson = (r: RecordRow): Json => (r.unit !== null && removed.has(r.unit.id) ? { ...(asJson(r) as object), unit: { ...r.unit, removed: true } } : asJson(r));
    const serials = pieceCounts(db, item), toCheck = returnsJsonOf(db, id, active);
    const pieces = (are: (mark: Mark) => boolean): number => active.reduce((sum, r) => sum + (marks.has(r.id) && are(marks.get(r.id)!) ? r.quantity : 0), 0);
    const inCheck = pieces((mark) => mark.order === undefined), prepared = pieces((mark) => mark.order !== undefined), setAside = consumableIn(db, id);
    const installed = active.reduce((sum, r) => sum + (r.installedIn === null ? 0 : r.quantity), 0);
    return {
        id: item.id, name: item.name, sku: item.sku, location: item.location, itemType: typeJson(item.type, as),
        quantity: item.quantity, availableQuantity: available, checkedOutCount: item.checkedOut, lostCount: item.lost,
        isLowStock: isLowStock(item, available), minimumQuantity: item.minimum, scanWarning: item.scanWarning,
        description: item.description,
        activeCheckouts: active.map((r) => ({ ...(statusJson(r) as object), ...assign(r), ...toCheck(r, marks.has(r.id)) })),
        lostCheckouts: lost.map(statusJson),
        expiryDate: item.expiryDate, categoryName: item.category?.name ?? null, categoryColor: colorOrNone(item.category?.color),
        tags: item.tags.map((t) => ({ id: t.id, name: t.name })),
        metadataImageUrl: item.product?.imageUrl ?? null, metadataBrand: item.product?.brand ?? null,
        metadataCategory: item.product?.category ?? null, metadataDescription: item.product?.description ?? null,
        allowPartial: item.allowPartial, buildableQuantity: kit ? available : 0, components: kit ? kitLines(item, as) : null,
        activeKitCheckouts: kit ? kitsOut(db, item.id, service, assign) : null,
        outForMaintenanceCount: item.maintenance, nextMaintenanceDue: dueDate(db, item.id),
        maintenanceOut: get(db, 'SELECT 1 FROM "MaintenanceVisits" AS "v" WHERE "v"."InventoryItemId" = ? AND "v"."ReturnedAt" IS NULL LIMIT 1', int(item.id)) !== undefined,
        ...(inCheck === 0 ? {} : { inCheck }),
        ...asideJson(prepared, setAside),
        ...(installed === 0 ? {} : { installed }),
        ...(serials === null ? {} : { serials: { ...serials } }),
        ...(unit === null ? {} : { unit }),
        ...locationIn(above, item.location),
    };
}
