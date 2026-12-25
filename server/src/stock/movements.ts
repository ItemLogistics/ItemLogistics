// The stock movements the reports read (#65 step 9, read only): consumables used and what came back of them, by Id.
import { all, int, type Db, type Row } from '../db/sqlite.ts';
import { idColumn, textColumn } from './checkouts.ts';
import { int32, pagedRows } from './items.ts';
import { namesPiece } from './units.ts';

export interface StockMovement {
    readonly id: number;
    readonly itemId: number;
    readonly changeType: string;
    readonly quantity: number;
    /** As stored (EF's text, UTC) */
    readonly timestamp: string;
    readonly notes: string | null;
    readonly jobNumber: string | null;
    readonly clientId: number | null;
    /** Who used it, typed at the checkout, or the machine it went into (#11) */
    readonly usedBy: string | null;
    readonly kitCheckoutId: number | null;
}

const movement = (r: Row): StockMovement => ({
    id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), changeType: String(r['ChangeType']),
    quantity: int32(r['Quantity'], 'Quantity'), timestamp: String(r['Timestamp']), notes: textColumn(r['Notes']),
    jobNumber: textColumn(r['JobNumber']), clientId: idColumn(r['ClientId'], 'ClientId'), usedBy: textColumn(r['UsedBy']),
    kitCheckoutId: idColumn(r['KitCheckoutId'], 'KitCheckoutId'),
});

/** Every movement with a job number. */
export async function jobMovements(db: Db): Promise<StockMovement[]> {
    const movements: StockMovement[] = [];
    await pagedRows(db, 'SELECT "i".* FROM "StockMovements" AS "i" WHERE "i"."Id" > ? AND "i"."JobNumber" IS NOT NULL ORDER BY "i"."Id" LIMIT ?',
        (r) => void movements.push(movement(r)));
    return movements;
}

export const clientMovements = (db: Db, client: number): StockMovement[] =>
    all(db, 'SELECT "i".* FROM "StockMovements" AS "i" WHERE "i"."ClientId" = ? ORDER BY "i"."Id"', int(client)).map(movement);

/** Whether it was used up in a machine (#11, move-install.ts): usedBy is that one then. With a kit it is always who took the kit. */
export const usedInMachine = (m: StockMovement): boolean => m.kitCheckoutId === null && m.usedBy !== null && namesPiece(m.usedBy);

/** What a movement adds to the used pieces: a Consume its quantity, anything else (a Restock) takes it off again. */
export const usedPieces = (m: StockMovement): number => (m.changeType === 'Consume' ? m.quantity : -m.quantity | 0);
