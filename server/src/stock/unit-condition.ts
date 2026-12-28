// A piece with a serial number gets a condition (#455, conditions.ts), another one, or none any more.
import { int, run } from '../db/db.ts';
import type { StockChange } from './change.ts';
import { conditions, notFound } from './conditions.ts';
import { itemOr } from './records.ts';
import { refuseUnlessReusable } from './unit-edit.ts';
import { pieceOf } from './unit-write.ts';
import { itemText, UNIT_LOG, type Condition } from './units.ts';

export interface SetCondition {
    /** The piece */
    readonly id: number;
    /** null: none any more */
    readonly conditionId: number | null;
}

/** The piece can be anywhere, also with somebody or lost; only a removed one is refused. */
export function setCondition(change: StockChange, { id, conditionId }: SetCondition): { id: number; condition: Condition | null } {
    const { db } = change, piece = pieceOf(change, null, id), item = itemOr(change, piece.itemId), before = piece.condition;
    refuseUnlessReusable(change, item);
    const next = conditionId === null ? null : conditions(db).find((c) => c.id === conditionId);
    if (next === undefined) throw notFound(change);
    if (next?.id === before?.id) return { id, condition: next };
    run(db, 'UPDATE "ItemUnits" SET "ConditionId" = ? WHERE "Id" = ?', next === null ? null : int(next.id), int(id));
    const called = itemText(item, { unit: piece });
    if (next === null) change.log(UNIT_LOG.condition, item.id, `Removed condition '${before!.name}' from '${called}'`);
    else if (before === null) change.log(UNIT_LOG.condition, item.id, `Added condition '${next.name}' to '${called}'`);
    else change.log(UNIT_LOG.condition, item.id, `Changed condition '${before.name}' of '${called}' to '${next.name}'`);
    return { id, condition: next };
}
