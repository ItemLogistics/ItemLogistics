// The devices of the software and the licences (#459), read: which ones have an entry, and what a scanned or typed text stands for when one is to get
// it. Each says where it is, as its open or lost record does (unit-status.ts): in a machine, set aside, in check, with somebody or lost, or else the
// place it belongs to.
import { all, int, type Db, type Row } from '../db/db.ts';
import { trimNet, upperOrdinal } from '../lib/dotnet-case.ts';
import { hasAssetNumbers } from '../modules/asset-number/name.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { holderIn, MARK_COLUMNS, markJoin } from './check-places.ts';
import { inEitherForm } from './code-forms.ts';
import { flag, linkOf, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { byCulture } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { foundIds, idsBySku } from './list.ts';
import { machineAt } from './machine-status.ts';
import { machinesLater } from './machines.ts';
import { placesAbove, placeText } from './place-tree.ts';
import { labelOf } from './software-label.ts';
import { isLicence, type SoftwareEntry } from './software-read.ts';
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
const FROM = `"ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" AND "i"."ItemType" = ${REUSABLE} LEFT JOIN "Locations" AS "l" ON "l"."Id" = "u"."LocationId"
    LEFT JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) ${markJoin('r')}`;

/** The pieces of these rows, each once and with its last record, by the name of the item and then the serial number. */
function devicesOf(db: Db, t: Translate, rows: readonly Row[]): Device[] {
    const above = placesAbove(db), where = machinesLater(db), holder = holderIn(t), named = (name: string): string => placeText(t, name, above.get(name) ?? []);
    const heldBy = (r: Row): string | null => {
        if (r['Record'] === null) return null;
        const ref = linkOf(r), stored = String(r['CheckedOutBy']), isLost = flag(r['IsLost']), check = textOrNull(r['CheckName']);
        if (ref !== null) return whereText(t, machineAt(ref, stored, where(ref), above), isLost);
        return isLost ? t('Lost') : r['Marked'] === null ? stored : holder(check === null ? null : named(check), stored);
    };
    const each = new Map(rows.map((r) => [int32(r['Id'], 'Id'), r]));
    return [...each.values()].sort((a, b) => byCulture(String(a['Name']), String(b['Name'])) || int32(a['ItemId'], 'ItemId') - int32(b['ItemId'], 'ItemId') || (String(a['SerialKey']) < String(b['SerialKey']) ? -1 : 1))
        .map((r) => {
            const place = textOrNull(r['Place']);
            return { unitId: int32(r['Id'], 'Id'), itemId: int32(r['ItemId'], 'ItemId'), item: String(r['Name']), serialNumber: String(r['SerialNumber']), place: place === null ? null : named(place), holder: heldBy(r) };
        });
}

/** The devices an entry is on. */
export const devicesWith = (db: Db, t: Translate, softwareId: number): Device[] => devicesOf(db, t, all(db, `SELECT ${COLUMNS} FROM ${FROM}
    WHERE "u"."RetiredAt" IS NULL AND "u"."Id" IN (SELECT "d"."UnitId" FROM "DeviceSoftware" AS "d" WHERE "d"."SoftwareId" = ?) ORDER BY "u"."Id", "r"."Id" NULLS FIRST`, int(softwareId)));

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
