// Reports > Serial numbers (#457): every piece with a serial number, for whoever compares the stock with the books or looks for the pieces with a condition (#455). A row says where the
// piece belongs, how it stands, and who has it or in which machine it is, as its open or lost record says it (stock/checkouts.ts).
//
// Of a piece without such a record maintenance and the checkouts without a number may have it, as they take pieces by count: it is said by
// the rule of the list of its item (unit-places.ts), which does not tell the shelf from maintenance. This list does when nothing of the item
// is on the shelf: a piece that is certainly there is in maintenance then, and any other is not on the shelf.
//
// The pieces, their records and the items are each read once for all, in pages. The items that have something out or lost without a number
// are read in groups, and where the pieces can be is worked out for each, as it depends on all of them.
import type { Db } from '../../../db/db.ts';
import { cultureCompareIgnoreCase } from '../../../lib/collate.ts';
import { containsIgnoreCase } from '../../../lib/dotnet-case.ts';
import { inTurns, sortInTurns, turn } from '../../../lib/event-loop.ts';
import { pieceCheckouts, standing, textColumn, type CheckoutRecord, type Standing } from '../../../stock/checkouts.ts';
import { holderInEnglish, type Holder, type OrderRef } from '../../../stock/check-places.ts';
import { allItems, codePointOrder, int32, pagedRows, REUSABLE, type StockItem } from '../../../stock/items.ts';
import { machineAt } from '../../../stock/machine-status.ts';
import { allInMaintenance, comesBack, machinesLater } from '../../../stock/machines.ts';
import { placesAbove } from '../../../stock/place-tree.ts';
import { freePlacesOf } from '../../../stock/unit-places.ts';
import { CONDITION, conditionOf, itemsGoneWithout, WITH_CONDITION, type Condition } from '../../../stock/units.ts';
import type { Installed } from '../../../stock/where-text.ts';
import { hasAssetNumbers } from '../../asset-number/name.ts';
import { machinePlace } from './checkout-list.ts';
import { clientIdOf, clientNames } from './lookups.ts';

export interface PieceFilter {
    readonly text: string | null;
    /** Only those with an additional number */
    readonly onlyNumbered: boolean;
    /** Only those with a condition, those without one, or those with this one, by its Id; null: all */
    readonly condition: 'any' | 'none' | number | null;
}

/** How a piece stands, the untranslated text: as its record does or, without one, as far as anybody knows. */
export type PieceState = Standing | 'On the shelf' | 'Maybe on the shelf' | 'Not on the shelf' | 'In maintenance';

export interface PieceRow {
    readonly itemName: string;
    readonly sku: string | null;
    readonly serial: string;
    /** Its additional number, null too while that module is off */
    readonly asset: string | null;
    readonly condition: Condition | null;
    /** Where it belongs: its own shelf, else where the item is */
    readonly location: string | null;
    readonly state: PieceState;
    /** Who has it, or had it when it was lost. Nobody has one that is in check or in a machine */
    readonly person: string | null;
    /** The client it is out to, or the one who has the machine it is in */
    readonly clientName: string | null;
    /** In check, or lost from there: place is null when that location is gone. order: it is set aside in that prepared order (#454), storedBy names it */
    readonly check: { readonly place: string | null; readonly order?: OrderRef } | null;
    /** Who has it or had it as the record holds it, in English; null without one */
    readonly storedBy: string | null;
    /** The machine it is in or was lost in, and where that is now */
    readonly installed: Omit<Installed, 'stays'> | null;
    /** The name of that machine; of one that was deleted since only this is left */
    readonly machine: string | null;
    /** It is in there now, and expected back from the client who has the machine */
    readonly expectedBack: boolean;
}

interface Piece {
    readonly id: number;
    readonly item: StockItem;
    readonly sku: string | null;
    readonly serial: string;
    readonly key: string;
    readonly asset: string | null;
    readonly condition: Condition | null;
    readonly shelf: string | null;
}

/** Those that are not removed. One an older release left on another item than a reusable one is none (unit-status.ts). */
async function activePieces(db: Db): Promise<Piece[]> {
    const items = await allItems(db), pieces: Piece[] = [], assets = hasAssetNumbers(db);
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."SerialKey", "u"."AssetNumber", "i"."SKU", "l"."Name" AS "Shelf", ${CONDITION}
        FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        LEFT JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id" ${WITH_CONDITION}
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => void pieces.push({
        id: int32(r['Id'], 'Id'), item: items.get(int32(r['InventoryItemId'], 'InventoryItemId'))!, sku: textColumn(r['SKU']),
        serial: String(r['SerialNumber']), key: String(r['SerialKey']), asset: assets ? textColumn(r['AssetNumber']) : null, condition: conditionOf(r), shelf: textColumn(r['Shelf']),
    }));
    return pieces;
}

/** An item with something out or lost without a number, and those of its pieces that have no record of their own. No kit has pieces, so it has no members. */
interface Asked extends StockItem { readonly members: readonly []; readonly pieces: number[]; readonly gone: number }

/** At most so many items are read together, and at most so many rows of a kind, unless one item alone has more. */
const GROUP = 100, GROUP_ROWS = 1_000;

function* groupsOf(asked: Iterable<Asked>): Generator<Asked[]> {
    let group: Asked[] = [], rows = 0;
    for (const item of asked) {
        const more = Math.max(item.pieces.length, item.gone);
        if (group.length === GROUP || (group.length > 0 && rows + more > GROUP_ROWS)) {
            yield group;
            [group, rows] = [[], 0];
        }
        group.push(item);
        rows += more;
    }
    if (group.length > 0) yield group;
}

/** How each of these pieces stands that have no open or lost record, by its Id. */
async function withoutRecord(db: Db, pieces: readonly Piece[]): Promise<Map<number, PieceState>> {
    const gone = await itemsGoneWithout(db), states = new Map<number, PieceState>(), asked = new Map<number, Asked>();
    await inTurns(pieces, ({ id, item }) => {
        const known = asked.get(item.id), count = gone.get(item.id);
        if (known !== undefined) known.pieces.push(id);
        else if (count !== undefined) asked.set(item.id, { ...item, members: [], pieces: [id], gone: count });
        else states.set(id, allInMaintenance(item, false) ? 'In maintenance' : 'On the shelf');
    });
    for (const group of groupsOf(asked.values())) for (const [item, places] of freePlacesOf(db, group)) {
        await turn();
        // What is there is on the shelf or in maintenance: then all of it is in maintenance
        const noneOnShelf = allInMaintenance(item, false);
        await inTurns(item.pieces, (id) => {
            const { there, records, lost } = places.of(id);
            states.set(id, records.length + lost.length === 0 ? (noneOnShelf ? 'In maintenance' : 'On the shelf') : there && !noneOnShelf ? 'Maybe on the shelf' : 'Not on the shelf');
        });
    }
    return states;
}

const hasIt = (asked: PieceFilter['condition'], condition: Condition | null): boolean =>
    asked === null || (asked === 'any' ? condition !== null : asked === 'none' ? condition === null : condition?.id === asked);

/** The pieces the filter leaves, by the name of their item in the language and then the serial number. holder: the request's text for who has what is set aside, which the filter finds it by. */
export async function pieceList(db: Db, { text, onlyNumbered, condition: asked }: PieceFilter, lang: string, holder: Holder = holderInEnglish): Promise<PieceRow[]> {
    const pieces = await activePieces(db), records = new Map<number, CheckoutRecord>();
    for (const record of await pieceCheckouts(db)) records.set(record.unitId!, record);
    const free = await withoutRecord(db, pieces.filter(({ id }) => !records.has(id)));
    const clients = clientNames(db), above = placesAbove(db), where = machinesLater(db);
    const around = (place: string | null): string[] => (place === null ? [] : above.get(place) ?? []).map(({ name }) => name);
    const byName = cultureCompareIgnoreCase(lang), listed: { row: PieceRow; item: number; key: string }[] = [];
    await inTurns(pieces, ({ id, item, sku, serial, key, asset, condition, shelf }) => {
        if (onlyNumbered && asset === null || !hasIt(asked, condition)) return;
        const about = { itemName: item.name, sku, serial, asset, condition, location: shelf ?? item.location }, r = records.get(id);
        let row: PieceRow, words: (string | null)[] = [];
        if (r === undefined) row = { ...about, state: free.get(id)!, person: null, clientName: null, check: null, installed: null, machine: null, expectedBack: false, storedBy: null };
        else {
            const state = standing(r), at = r.installedIn === null ? null : where(r.installedIn), clientId = clientIdOf(r, where);
            const installed = at === null ? null : machineAt(r.installedIn!, r.checkedOutBy, at, above), machine = installed?.machine ?? (r.inMachine ? r.checkedOutBy : null);
            row = {
                ...about, state, person: r.check !== null || machine !== null ? null : r.checkedOutBy, clientName: clientId === null ? null : clients.get(clientId)?.name ?? null,
                check: r.check, storedBy: r.checkedOutBy, installed, machine, expectedBack: at !== null && state === 'Installed' && comesBack(r, at),
            };
            words = [row.person, row.clientName, ...(r.check?.order === undefined ? [] : [holder(null, r.checkedOutBy), r.check.order.location]), machine, r.check?.place ?? null, ...around(r.check?.place ?? null), ...machinePlace({ installed, standing: state })];
        }
        if (text === null || [item.name, sku, serial, asset, row.location, ...around(row.location), ...words].some((word) => word !== null && containsIgnoreCase(word, text)))
            listed.push({ row, item: item.id, key });
    });
    return (await sortInTurns(listed, (a, b) => byName(a.row.itemName, b.row.itemName) || a.item - b.item || codePointOrder(a.key, b.key))).map(({ row }) => row);
}
