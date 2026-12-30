// The bookings of a kit (#65 step 10e), with the rules of the .NET app's KitService: its members, and the whole kit out,
// back and lost. The counts of the consumables are in kit-count.ts.
//
// A kit has no stock of its own. A checkout takes the reusable members as records of their own (CheckoutRecords, with the
// KitCheckoutId) and uses the consumable ones up (StockMovements), and notes in KitConsumableAllocations what went out,
// so that the rest can come back. The records of the members can also be booked one by one (stock/records.ts); one that is
// closed already is left alone here.
import { all, get, insert, int, run, type Row } from '../../db/db.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { findBorrower, jobNumber, jobSuffix, type Borrower } from '../../stock/borrower.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { addMovement, INT_MAX, setQuantity, tellLowStock } from '../../stock/consume.ts';
import { RECORD_COLUMNS, recordRow } from '../../stock/dto.ts';
import { availableOf, itemById, type KitPart, type StockItem } from '../../stock/item-row.ts';
import { CONSUMABLE, KIT, REUSABLE } from '../../stock/items.ts';
import { count, kitLabel, kitOutOr, setsKitsAside, uncounted, type KitOut, type Usage } from './kit-count.ts';
import { insertRecord } from '../../stock/record-rows.ts';
import { atLeastOne, setCheckedOut, setCounters } from '../../stock/records.ts';
import { freeSealed } from '../../stock/seal-read.ts';
import { refuseSealed, sealedText } from '../../stock/seal-rules.ts';
import { serviceFor } from '../../stock/services.ts';

// ---- the members of a kit ----

function kitOr(change: StockChange, id: number): StockItem {
    const item = itemById(change.db, id);
    if (item === null) throw new Refused(change.t('Kit not found.'));
    if (item.type !== KIT) throw new Refused(change.t('This item is not a kit.'));
    return item;
}

const memberRow = (change: StockChange, kitId: number, componentItemId: number): Row | undefined =>
    get(change.db, `SELECT "k"."Id", "i"."Name" FROM "KitComponents" AS "k" LEFT JOIN "InventoryItems" AS "i" ON "k"."ComponentItemId" = "i"."Id"
        WHERE "k"."KitItemId" = ? AND "k"."ComponentItemId" = ? ORDER BY "k"."Id" LIMIT 1`, int(kitId), int(componentItemId));

/** The member of a kit, or the refusal without it; its name for the log. */
function memberOr(change: StockChange, kitId: number, componentItemId: number): { readonly id: bigint; readonly name: string } {
    const row = memberRow(change, kitId, componentItemId);
    if (row === undefined) throw new Refused(change.t('That item is not part of this kit.'));
    return { id: int(Number(row['Id'])), name: String(row['Name'] ?? componentItemId) };
}

/** Puts an item into a kit, or changes how many of it one kit takes. */
export function linkMember(change: StockChange, input: { readonly kitId: number; readonly componentItemId: number; readonly quantity: number }): void {
    const kit = kitOr(change, input.kitId);
    if (input.componentItemId === kit.id) throw new Refused(change.t('A kit cannot contain itself.'));
    const item = itemById(change.db, input.componentItemId);
    if (item === null) throw new Refused(change.t('Component item not found.'));
    if (item.type === KIT) throw new Refused(change.t('A kit cannot contain another kit.'));
    const quantity = Math.max(1, input.quantity);
    const row = memberRow(change, kit.id, item.id);
    if (row === undefined) run(change.db, 'INSERT INTO "KitComponents" ("KitItemId", "ComponentItemId", "Quantity") VALUES (?, ?, ?)', int(kit.id), int(item.id), int(quantity));
    else run(change.db, 'UPDATE "KitComponents" SET "Quantity" = ? WHERE "Id" = ?', int(quantity), int(Number(row['Id'])));
    change.log('KitComponentLinked', kit.id, `Linked ${quantity}x '${item.name}' to kit '${kit.name}'`);
}

export function unlinkMember(change: StockChange, input: { readonly kitId: number; readonly componentItemId: number }): void {
    const kit = kitOr(change, input.kitId);
    const { name } = memberOr(change, kit.id, input.componentItemId);
    run(change.db, 'DELETE FROM "KitComponents" WHERE "KitItemId" = ? AND "ComponentItemId" = ?', int(kit.id), int(input.componentItemId));
    change.log('KitComponentUnlinked', kit.id, `Removed '${name}' from kit '${kit.name}'`);
}

export function setMemberQuantity(change: StockChange, input: { readonly kitId: number; readonly componentItemId: number; readonly quantity: number }): void {
    const kit = kitOr(change, input.kitId);
    const { id, name } = memberOr(change, kit.id, input.componentItemId);
    const quantity = Math.max(1, input.quantity);
    run(change.db, 'UPDATE "KitComponents" SET "Quantity" = ? WHERE "Id" = ?', int(quantity), id);
    change.log('KitComponentQuantity', kit.id, `Set '${name}' to ${quantity} per kit in '${kit.name}'`);
}

// ---- the whole kit ----

export interface CheckOutKit {
    readonly kitId: number;
    readonly quantity: number;
    readonly checkedOutBy: string | null;
    readonly clientId: number | null;
    readonly notes: string | null;
    /** Go on with what is there when a member is short; only a kit that allows it. */
    readonly allowPartialFallback: boolean;
    readonly jobNumber: string | null;
    /** What was agreed with the client that the kit belongs to (#461), with every reusable member; one that does not fit counts as none. */
    readonly serviceId?: number | null;
}

/** How many pieces of a member a kit can take by count: a sealed one (#460) never goes that way. */
const freeOf = ({ db }: StockChange, item: StockItem): number => availableOf(item) - (item.type === REUSABLE ? freeSealed(db, item) : 0);

/**
 * The members of which less is there than so many kits take, as the API writes them. sealed: how many of the available ones are sealed, with the line
 * that says so, only when that alone makes it too few: the page of the kit shows them as available.
 */
const shortages = (change: StockChange, members: readonly KitPart[], kits: number): Json[] => members
    .map((m) => ({ m, required: Math.min(m.perKit * kits, INT_MAX), sealed: m.item.type === REUSABLE ? freeSealed(change.db, m.item) : 0 }))
    .filter(({ m, required, sealed }) => m.available - sealed < required)
    .map(({ m, required, sealed }) => ({
        componentItemId: m.item.id, name: m.item.name, itemType: m.item.type === REUSABLE ? REUSABLE : CONSUMABLE, required, available: m.available - sealed,
        ...(m.available < required ? {} : { sealed, sealedText: sealedText(change, sealed) }),
    }));

interface Taking extends Borrower {
    readonly kit: StockItem;
    readonly kitCheckoutId: number;
    readonly job: string | null;
    readonly notes: string | null;
    readonly serviceId: number | null;
}

/** A consumable member is used up when the kit goes out; what went out is noted for the count. */
function takeConsumable(change: StockChange, item: StockItem, quantity: number, { kit, kitCheckoutId, clientId, name, job }: Taking): void {
    const left = item.quantity - quantity, notes = `Kit '${kit.name}' checkout`;
    setQuantity(change, item, left);
    addMovement(change, item, { type: 'Consume', quantity, notes, jobNumber: job, clientId, usedBy: name, kitCheckoutId });
    change.event('item.consumed', { item: { id: item.id, name: item.name }, actor: change.actor.username, quantity, notes });
    tellLowStock(change, item, left);
    run(change.db, `INSERT INTO "KitConsumableAllocations" ("KitCheckoutId", "ConsumableItemId", "AllocatedQuantity", "UsedQuantity", "ReconciledAt")
        VALUES (?, ?, ?, ?, NULL)`, int(kitCheckoutId), int(item.id), int(quantity), int(quantity));
}

function takeReusable(change: StockChange, item: StockItem, quantity: number, { kitCheckoutId, clientId, name, job, notes, serviceId }: Taking): void {
    insertRecord(change, {
        itemId: item.id, checkedOutBy: name, quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes, clientId, jobNumber: job,
        writtenOffAt: null, writtenOffBy: null, kitCheckoutId, unit: null, installedIn: null, comesBack: null, installedFor: null, serviceId,
    });
    setCheckedOut(change, item, item.checkedOut + quantity);
}

/** Somebody takes whole kits. When a member is short nothing is booked, and the answer says what is missing. */
export function checkOutKit(change: StockChange, input: CheckOutKit): Json {
    atLeastOne(change, input.quantity);
    const kit = kitOr(change, input.kitId);
    if (kit.members.length === 0) throw new Refused(change.t('This kit has no items. Add members before checking it out.'));
    const short = shortages(change, kit.members, input.quantity);
    if (short.length > 0 && !(kit.allowPartial && input.allowPartialFallback))
        return { completed: false, needsConfirmation: true, allowPartial: kit.allowPartial, shortages: short };

    const borrower = findBorrower(change.db, input.clientId, input.checkedOutBy), { clientId, name } = borrower;
    const job = jobNumber(input.jobNumber), serviceId = serviceFor(change, clientId, input.serviceId);
    const kitCheckoutId = insert(change.db, `INSERT INTO "KitCheckouts" ("KitItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt",
        "IsLost", "Notes", "ClientId", "JobNumber", "NeedsReconciliation", "ReconciledAt", "ServiceId") VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?, 0, NULL, ?)`,
        int(kit.id), name, int(input.quantity), change.at, input.notes, clientId === null ? null : int(clientId), job, serviceId === null ? null : int(serviceId));
    const taking: Taking = { ...borrower, kit, kitCheckoutId, job, notes: input.notes, serviceId };
    for (const member of kit.members) {
        const item = itemById(change.db, member.item.id)!;
        const quantity = Math.min(member.perKit * input.quantity, freeOf(change, item));
        if (quantity <= 0) continue;
        if (item.type === REUSABLE) takeReusable(change, item, quantity, taking);
        else if (item.type === CONSUMABLE) takeConsumable(change, item, quantity, taking);
    }
    change.log('KitCheckOut', kit.id, `'${name}' checked out ${input.quantity}x kit '${kit.name}'${jobSuffix(job)}`);
    change.notice('checkout', { item: kit.name, by: name, client: null, quantity: input.quantity });
    change.event('kit.checkout', { kit: { id: kit.id, name: kit.name }, actor: change.actor.username, checkedOutBy: name, quantity: input.quantity });
    return { completed: true, needsConfirmation: false, allowPartial: kit.allowPartial, shortages: [] };
}

/** Closes the records of the kit's members that are still open, back into the stock or lost. */
function closeRecords(change: StockChange, out: KitOut, lost: boolean): void {
    const records = all(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."KitCheckoutId" = ? AND "r"."CheckedInAt" IS NULL
        AND "r"."IsLost" = 0 ORDER BY "r"."Id"`, int(out.id)).map(recordRow);
    // Nobody is asked about a seal here, nor where a broken one goes
    if (!lost) for (const record of records) refuseSealed(change, record);
    for (const record of records) {
        run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = ?, "IsLost" = ? WHERE "Id" = ?', change.at, int(lost ? 1 : 0), int(record.id));
        const item = itemById(change.db, record.itemId);
        if (item === null || item.type !== REUSABLE) continue;
        if (lost) setCounters(change, item, item.checkedOut - record.quantity, item.lost + record.quantity);
        else setCheckedOut(change, item, item.checkedOut - record.quantity);
    }
}

/** A kit comes back. usage: the count of its consumables; null when nobody counted them. */
export function checkInKit(change: StockChange, kitCheckoutId: number, usage: readonly Usage[] | null): void {
    const out = kitOutOr(change, kitCheckoutId);
    if (out.isLost) throw new Refused(change.t('This kit was marked lost and cannot be checked in.'));
    if (out.checkedInAt !== null) throw new Refused(change.t('This kit is already checked in.'));
    closeRecords(change, out, false);
    run(change.db, 'UPDATE "KitCheckouts" SET "CheckedInAt" = ? WHERE "Id" = ?', change.at, int(out.id));
    if (usage !== null) count(change, out, usage);
    else if (setsKitsAside(change.db) && uncounted(change.db, out.id).length > 0)
        run(change.db, 'UPDATE "KitCheckouts" SET "NeedsReconciliation" = 1 WHERE "Id" = ?', int(out.id));
    change.log('KitCheckIn', out.kitItemId, `'${out.checkedOutBy}' checked in kit '${kitLabel(out)}'`);
    change.notice('checkin', { item: out.kitName ?? 'Kit', by: out.checkedOutBy, quantity: out.quantity });
}

/** A kit is lost with the members that are still out; its consumables count as used. */
export function markKitLost(change: StockChange, kitCheckoutId: number): void {
    const out = kitOutOr(change, kitCheckoutId);
    if (out.isLost) throw new Refused(change.t('This kit is already marked lost.'));
    if (out.checkedInAt !== null) throw new Refused(change.t('Cannot mark a returned kit as lost.'));
    closeRecords(change, out, true);
    run(change.db, 'UPDATE "KitCheckouts" SET "IsLost" = 1, "CheckedInAt" = ? WHERE "Id" = ?', change.at, int(out.id));
    change.log('KitLost', out.kitItemId, `Kit '${kitLabel(out)}' (checked out by '${out.checkedOutBy}') marked as lost`);
    change.notice('lost', { item: out.kitName ?? 'Kit', by: out.checkedOutBy, quantity: out.quantity });
}
