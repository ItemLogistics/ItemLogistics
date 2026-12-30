// The devices of the software and the licences (#459), read: which ones have an entry, and what a scanned or typed text stands for when one is to get
// it. For the report, all of them at once. Each says where it is, as its open or lost record does (unit-status.ts): in a machine, set aside, in check, with somebody or lost, or else the
// place it belongs to.
import { all, int, type Db, type Row } from '../db/db.ts';
import { trimNet, upperOrdinal } from '../lib/dotnet-case.ts';
import { inTurns, sortInTurns } from '../lib/event-loop.ts';
import { hasAssetNumbers } from '../modules/asset-number/name.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { holderIn, MARK_COLUMNS, markJoin } from './check-places.ts';
import { inEitherForm } from './code-forms.ts';
import { flag, linkOf, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { byCulture } from './item-row.ts';
import { int32, pagedRows, REUSABLE } from './items.ts';
import { foundIds, idsBySku } from './list.ts';
import { machineAt } from './machine-status.ts';
import { machinesLater } from './machines.ts';
import { placesAbove, placeText, type Above } from './place-tree.ts';
import { labelOf } from './software-label.ts';
import { DEVICES, isLicence, type SoftwareEntry } from './software-read.ts';
import { unitByAsset, unitsBySerial } from './units.ts';
import { whereText } from './where-text.ts';

export type Device = {
    readonly unitId: number;
    readonly itemId: number;
    readonly item: string;
    readonly serialNumber: string;
    /** Where it belongs, with the places around that one */
    readonly place: string | null;
    /** Who or what has it now; null: nobody */
    readonly holder: string | null;
};

const COLUMNS = `"u"."Id", "u"."SerialNumber", "u"."SerialKey", "u"."AssetNumber", "i"."Id" AS "ItemId", "i"."Name", coalesce("l"."Name", "i"."Location") AS "Place",
    "r"."Id" AS "Record", "r"."CheckedOutBy", "r"."IsLost", "r"."InstalledInUnitId", "r"."InstalledInClientMachineId", ${MARK_COLUMNS}`;
const PIECES = `"ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" AND "i"."ItemType" = ${REUSABLE} LEFT JOIN "Locations" AS "l" ON "l"."Id" = "u"."LocationId"`;
const FROM = `${PIECES}
    LEFT JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) ${markJoin('r')}`;
/** The same with the last of those records alone, so with one row for each piece. */
const LAST = `${PIECES}
    LEFT JOIN "CheckoutRecords" AS "r" ON "r"."Id" = (SELECT max("o"."Id") FROM "CheckoutRecords" AS "o" WHERE "o"."UnitId" = "u"."Id" AND ("o"."CheckedInAt" IS NULL OR "o"."IsLost" <> 0)) ${markJoin('r')}`;

/** Who or what has the piece of a row, as its record says it, for a text in any language once all is read; null: nobody. */
function holders(db: Db, above: Above): (r: Row) => (t: Translate) => string | null {
    const where = machinesLater(db);
    return (r) => {
        if (r['Record'] === null) return () => null;
        const ref = linkOf(r), stored = String(r['CheckedOutBy']), isLost = flag(r['IsLost']), check = textOrNull(r['CheckName']);
        if (ref !== null) {
            const machine = machineAt(ref, stored, where(ref), above);
            return (t) => whereText(t, machine, isLost);
        }
        return (t) => (isLost ? t('Lost') : r['Marked'] === null ? stored : holderIn(t)(check === null ? null : placeText(t, check, above.get(check) ?? []), stored));
    };
}

const inOrder = (a: Row, b: Row): number => byCulture(String(a['Name']), String(b['Name'])) || int32(a['ItemId'], 'ItemId') - int32(b['ItemId'], 'ItemId') || (String(a['SerialKey']) < String(b['SerialKey']) ? -1 : 1);

/** The pieces of these rows, each once and with its last record, by the name of the item and then the serial number. */
function devicesOf(db: Db, t: Translate, rows: readonly Row[]): Device[] {
    const above = placesAbove(db), heldBy = holders(db, above);
    const each = new Map(rows.map((r) => [int32(r['Id'], 'Id'), r]));
    return [...each.values()].sort(inOrder)
        .map((r) => {
            const place = textOrNull(r['Place']);
            return { unitId: int32(r['Id'], 'Id'), itemId: int32(r['ItemId'], 'ItemId'), item: String(r['Name']), serialNumber: String(r['SerialNumber']), place: place === null ? null : placeText(t, place, above.get(place) ?? []), holder: heldBy(r)(t) };
        });
}

/** The devices an entry is on. */
export const devicesWith = (db: Db, t: Translate, softwareId: number): Device[] => devicesOf(db, t, all(db, `SELECT ${COLUMNS} FROM ${FROM}
    WHERE "u"."RetiredAt" IS NULL AND "u"."Id" IN (SELECT "d"."UnitId" FROM "DeviceSoftware" AS "d" WHERE "d"."SoftwareId" = ?) ORDER BY "u"."Id", "r"."Id" NULLS FIRST`, int(softwareId)));

/** A device in a list of all of them, as it is read once for the page, the search and the file. */
export interface ListedDevice extends Omit<Device, 'place' | 'holder'> {
    readonly sku: string | null;
    /** Its additional number, null too while that module is off */
    readonly asset: string | null;
    /** The name of the place it belongs to, and the names of the places that one is in */
    readonly place: string | null;
    readonly around: readonly string[];
    readonly holder: (t: Translate) => string | null;
}

/** The devices of every entry, by its Id; one on no device is not in it. All are read once, in pages. */
export async function devicesByEntry(db: Db): Promise<Map<number, ListedDevice[]>> {
    const rows: Row[] = [], links = new Map<number, number[]>(), hasAssets = hasAssetNumbers(db);
    // One row for each piece, as the pages go by its Id: with its last record alone
    await pagedRows(db, `SELECT ${COLUMNS}, "i"."SKU" FROM ${LAST} WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL AND "u"."Id" IN (SELECT "d"."UnitId" FROM "DeviceSoftware" AS "d") ORDER BY "u"."Id" LIMIT ?`, (r) => void rows.push(r));
    await pagedRows(db, `SELECT "d"."Id", "d"."SoftwareId", "d"."UnitId" FROM ${DEVICES} WHERE "d"."Id" > ? ORDER BY "d"."Id" LIMIT ?`, (r) => {
        const unit = int32(r['UnitId'], 'UnitId'), known = links.get(unit), entry = int32(r['SoftwareId'], 'SoftwareId');
        if (known === undefined) links.set(unit, [entry]); else known.push(entry);
    });
    const above = placesAbove(db), heldBy = holders(db, above), found = new Map<number, ListedDevice[]>();
    await inTurns(await sortInTurns(rows, inOrder), (r) => {
        const unitId = int32(r['Id'], 'Id'), place = textOrNull(r['Place']);
        const device: ListedDevice = {
            unitId, itemId: int32(r['ItemId'], 'ItemId'), item: String(r['Name']), sku: textOrNull(r['SKU']), serialNumber: String(r['SerialNumber']), asset: hasAssets ? textOrNull(r['AssetNumber']) : null,
            place, around: place === null ? [] : (above.get(place) ?? []).map(({ name }) => name), holder: heldBy(r),
        };
        for (const entry of links.get(unitId) ?? []) {
            const known = found.get(entry);
            if (known === undefined) found.set(entry, [device]); else known.push(device);
        }
    });
    return found;
}

/** How many devices an answer names, and how many items the words are looked for in. */
const MOST = 50, MOST_ITEMS = 1_000;

export interface Found {
    readonly devices: readonly Device[];
    /** So many more there are, which are not named */
    readonly more: number;
    /** The words were not found, only similar ones */
    readonly isSimilar: boolean;
    /** The text stands for the one device that is named and for nothing else, so that it can be put on it without a question */
    readonly isExact: boolean;
    /** Why no device is named; it never repeats what was looked for */
    readonly why: string | null;
}

/**
 * What a text stands for when an entry is to be put on a device: a serial number, an additional number, or the SKU of an item, which stands for its numbered pieces;
 * only for words somebody typed, and when it is none of these, the items the search finds. Only devices that can get the entry are named: of several, not those
 * that have it already.
 */
export function findDevices(db: Db, t: Translate, entry: SoftwareEntry, text: string | null, isTyped: boolean): Found {
    const none = (why: string): Found => ({ devices: [], more: 0, isSimilar: false, isExact: false, why });
    const code = trimNet(text ?? '');
    if (code === '') return none(t('No device found.'));
    const units = new Set<number>(), items = new Set<number>();
    inEitherForm(code, (form) => {
        const here = [...unitsBySerial(db, form).filter((unit) => !unit.retired).map(({ id }) => ({ id, to: units })), ...idsBySku(db, form).map((id) => ({ id, to: items }))];
        for (const { id, to } of here) to.add(id);
        return here;
    });
    const hasAssets = hasAssetNumbers(db), asset = hasAssets ? unitByAsset(db, code) : null;
    if (asset?.retired === false) units.add(asset.id);
    let isSimilar = false;
    if (isTyped && units.size + items.size === 0) {
        const { ids, similar } = foundIds(db, code, MOST_ITEMS);
        for (const id of ids) items.add(id);
        isSimilar = similar;
    }
    const rows = all(db, `SELECT ${COLUMNS}, "c"."Name" AS "Category", "c"."HasSoftware", (SELECT 1 FROM "DeviceSoftware" AS "d" WHERE "d"."UnitId" = "u"."Id" AND "d"."SoftwareId" = ? LIMIT 1) AS "Has"
        FROM ${FROM} LEFT JOIN "Categories" AS "c" ON "c"."Id" = "i"."CategoryId" WHERE "u"."RetiredAt" IS NULL AND ("u"."Id" IN ${idsIn()} OR "i"."Id" IN ${idsIn()}) ORDER BY "u"."Id", "r"."Id" NULLS FIRST`,
    int(entry.id), JSON.stringify([...units]), JSON.stringify([...items]));
    const isOne = new Set(rows.map((r) => r['Id'])).size === 1, isExact = isOne && !isSimilar;
    if (rows.length === 0) return none(units.size + items.size === 0 ? t('No device found.') : t('Only a piece with a serial number can have software.'));
    // One that has it already is named all the same when it is the one: putting it on again is a success
    if (isExact && rows[0]!['Has'] !== null) return { devices: devicesOf(db, t, rows), more: 0, isSimilar, isExact, why: null };
    const can = rows.filter((r) => flag(r['HasSoftware']));
    if (can.length === 0) {
        const [first] = rows, category = textOrNull(first!['Category']);
        return none(category === null ? t('{0} has no category, so it cannot have software.', String(first!['Name'])) : t('Software is not switched on for the category {0} (Settings > Categories).', category));
    }
    const without = can.filter((r) => r['Has'] === null);
    if (without.length === 0) return none(t('It is on all of these devices already.'));
    if (isLicence(entry) && entry.used >= entry.seats!) return none(t('No seat of {0} is free.', labelOf(entry.name, entry.version)));
    // Those whose own number holds the words come before the other pieces of their item
    const words = upperOrdinal(code), numbers = (r: Row): string => upperOrdinal([r['SerialNumber'], ...(hasAssets ? [r['AssetNumber'] ?? ''] : [])].join('\n'));
    const holds = new Set(without.filter((r) => numbers(r).includes(words)).map((r) => int32(r['Id'], 'Id')));
    const found = devicesOf(db, t, without), sorted = [...found.filter(({ unitId }) => holds.has(unitId)), ...found.filter(({ unitId }) => !holds.has(unitId))];
    return { devices: sorted.slice(0, MOST), more: Math.max(0, sorted.length - MOST), isSimilar, isExact, why: null };
}
