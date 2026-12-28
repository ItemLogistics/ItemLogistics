// The additional number of a piece with a serial number (#457): one for each piece, such as the inventory number of the bookkeeping,
// entered, changed and cleared by Admin and Manager while its module is on (modules/asset-number). It says nothing about the stock:
// no booking asks for it, and no webhook, push or mail has it.
//
// It is there once in the whole database, compared as serial numbers are (AssetKey, with an index that is unique). A piece that left
// the stock keeps its number, as the books still have it. One whose serial number was only removed is among the pieces without a
// number again and may get another serial number, so whoever enters its additional number anew takes it from there.
import { get, int, run } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { assetNumber as module } from '../modules/asset-number/module.ts';
import { hasAssetNumbers } from '../modules/asset-number/name.ts';
import { Refused, type StockChange } from './change.ts';
import { flag, textOrNull } from './dto.ts';
import { int32 } from './items.ts';
import { itemOr } from './records.ts';
import { refuseUnlessReusable, SERIAL_MAX, UNPRINTABLE } from './unit-edit.ts';
import { pieceOf } from './unit-write.ts';
import { itemText, serialKey, UNIT_LOG } from './units.ts';

/** The number as it is stored, by the rules of a serial number; null for an empty one, which clears it. */
function numberText({ t }: StockChange, entered: string | null): string | null {
    if (isBlank(entered)) return null;
    const number = trimNet(entered!);
    if (number.length > SERIAL_MAX) throw new Refused(t('The number can have at most {0} characters.', SERIAL_MAX));
    if (number.includes(';')) throw new Refused(t('The number cannot contain a semicolon.'));
    if (UNPRINTABLE.test(number)) throw new Refused(t('The number contains characters that cannot be printed.'));
    return number;
}

function store(change: StockChange, id: number, number: string | null): void {
    run(change.db, 'UPDATE "ItemUnits" SET "AssetNumber" = ?, "AssetKey" = ? WHERE "Id" = ?', number, number === null ? null : serialKey(number), int(id));
}

/** Another piece with this number: refused, or the number is taken from it. */
function free(change: StockChange, id: number, number: string): void {
    const { db, t } = change;
    const row = get(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."AssetNumber", "u"."RetiredAt", "u"."LeftStock", "i"."Name" FROM "ItemUnits" AS "u"
        LEFT JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" WHERE "u"."AssetKey" = ? AND "u"."Id" <> ?`, serialKey(number), int(id));
    if (row === undefined) return;
    const name = textOrNull(row['Name']), held = String(row['AssetNumber']), itemId = int32(row['InventoryItemId'], 'InventoryItemId');
    // A piece of an item that is gone is none (units.ts)
    if (name !== null) {
        const piece = itemText({ name }, { unit: { serialNumber: String(row['SerialNumber']) } });
        if (row['RetiredAt'] === null) throw new Refused(t('{0} is already the number of {1}.', held, piece));
        if (flag(row['LeftStock'])) throw new Refused(t('{0} is already the number of {1}, which has left the stock.', held, piece));
        change.log(UNIT_LOG.asset, itemId, `Removed additional number '${held}' from '${piece}'`);
    }
    store(change, int32(row['Id'], 'Id'), null);
}

export interface SetAssetNumber {
    /** The piece */
    readonly id: number;
    readonly number: string | null;
}

/** A piece gets this additional number, another one, or none any more. */
export function setAssetNumber(change: StockChange, { id, number }: SetAssetNumber): { id: number; assetNumber: string | null } {
    const { t } = change;
    if (!hasAssetNumbers(change.db)) throw new Refused(t('The {0} module is disabled.', t(module.name)));
    const next = numberText(change, number), piece = pieceOf(change, null, id), item = itemOr(change, piece.itemId), before = piece.assetNumber;
    refuseUnlessReusable(change, item);
    if (next === before) return { id, assetNumber: next };
    if (next !== null) free(change, id, next);
    store(change, id, next);
    const called = itemText(item, { unit: piece });
    if (next === null) change.log(UNIT_LOG.asset, item.id, `Removed additional number '${before}' from '${called}'`);
    else if (before === null) change.log(UNIT_LOG.asset, item.id, `Added additional number '${next}' to '${called}'`);
    else change.log(UNIT_LOG.asset, item.id, `Changed additional number '${before}' of '${called}' to '${next}'`);
    return { id, assetNumber: next };
}
