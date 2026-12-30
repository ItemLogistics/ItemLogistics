// Parts installed in machines (#11, read only). A machine is a piece with a serial number (#10), or a client's machine that is
// not in the inventory (ClientMachines). A part is any reusable item in one; a part with a number can be a machine itself. They
// go in by move-install.ts and come out by takeOut (records.ts); what is refused because of them is in install.ts.
//
// An installed part is an open checkout record with a link to its machine, as a piece in check is an open record with a mark
// (check-places.ts). The link stays when the record ends, as its history. A lost part still counts as inside, one that was
// written off does not: INSIDE is that condition everywhere.
//
// Where a part is, is never stored: it is read from the outermost machine, the last one on the way from a part upwards. A lost
// machine ends that way, as nobody knows where it is. The file can have been changed by hand or by an older release: a machine
// that is gone, or has no number any more, counts as none, its parts then have only the text in CheckedOutBy, and a circle ends
// at the first machine seen twice.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { efTicks } from '../lib/zone.ts';
import { displayName } from '../modules/dashboard/summary.ts';
import { machines } from '../modules/machines/module.ts';
import { read } from '../modules/manifest.ts';
import { isOn } from '../modules/registry.ts';
import { inCheckOf, MARK_COLUMNS, markJoin, orderIn, setAsideOf, type OrderRef } from './check-places.ts';
import { flag, intOrNull, linkOf, RECORD_COLUMNS, recordRow, textOrNull, type MachineRef, type RecordRow, type RecordUnit } from './dto.ts';
import { idsIn } from './in-list.ts';
import { byCulture, itemById } from './item-row.ts';
import { Availability, int32, ITEM_COLUMNS, stockItem, type StockItem } from './items.ts';
import { itemText, openRecordOf, PART_LOG, serialKey, unitById, type Unit } from './units.ts';

export { PART_LOG };
export type { MachineRef };

export interface Machine {
    readonly ref: MachineRef;
    /** null for a client's machine */
    readonly itemId: number | null;
    readonly name: string;
    readonly number: string;
    /** Laptop T14 (S/N 5CG123) */
    readonly text: string;
}

export interface MachineClient {
    readonly id: number;
    readonly name: string;
}

export interface ClientMachine extends Machine {
    /** null when an older release deleted the client. */
    readonly client: MachineClient | null;
}

/** Where a machine is, and so everything in it. */
export interface Whereabouts {
    /** This machine first, then the one it is in and so on: the last one is the outermost, or the first lost one. Empty: it is gone. */
    readonly chain: readonly Machine[];
    /** Of the last one in the chain; a client's machine is always out. */
    readonly state: 'free' | 'out' | 'check' | 'maintenance' | 'lost';
    /** Who has it, while it is out */
    readonly holder: string | null;
    readonly client: MachineClient | null;
    /** What was agreed with that client that its checkout belongs to (#461), by Id, only when it says one; it can lead nowhere */
    readonly serviceId?: number;
    /** Its shelf while it is free, the check place while it is in check */
    readonly location: string | null;
    /** The prepared order it is set aside in (#454), only then: it is in check without a place */
    readonly order?: OrderRef;
    /** While it is out: since when, as stored: the loan. In another machine that is with a client: since when it was not at home (awaySince). Null for a client's machine itself. */
    readonly since: string | null;
}

/** A part in a machine. Pieces without a serial number of one item are one part, those that are lost another. */
export interface Part {
    readonly itemId: number;
    /** The name of the item */
    readonly name: string;
    readonly unit: RecordUnit | null;
    readonly quantity: number;
    readonly lost: boolean;
    /** Expected back from the client who has the machine: listed apart from those that stay */
    readonly comesBack: boolean;
    /** What is installed in this piece */
    readonly parts: readonly Part[];
}

const LINK = { own: 'InstalledInUnitId', client: 'InstalledInClientMachineId' } as const;
const INSIDE = '("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0)';
const INSTALLED = '("r"."InstalledInUnitId" IS NOT NULL OR "r"."InstalledInClientMachineId" IS NOT NULL) AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0';

/** Whether anything is in a machine now. */
export const isAnyInstalled = (db: Db): boolean => get(db, `SELECT 1 WHERE EXISTS (SELECT 1 FROM "CheckoutRecords" AS "r" WHERE ${INSTALLED})`) !== undefined;

export const sameMachine = (a: MachineRef | null, b: MachineRef | null): boolean => a !== null && b !== null && a.kind === b.kind && a.id === b.id;

const machine = (ref: MachineRef, itemId: number | null, name: string, number: string): Machine =>
    ({ ref, itemId, name, number, text: itemText({ name }, { unit: { serialNumber: number } }) });

const clientOf = (r: Row): MachineClient | null => (r['ClientId'] === null ? null
    : { id: int32(r['ClientId'], 'ClientId'), name: displayName(String(r['FirstName']), textOrNull(r['LastName'])) });

const clientMachines = (db: Db, where: string, ...values: readonly (bigint | string)[]): ClientMachine[] =>
    all(db, `SELECT "k"."Id", "k"."Name", "k"."Number", "c"."Id" AS "ClientId", "c"."FirstName", "c"."LastName"
        FROM "ClientMachines" AS "k" LEFT JOIN "Clients" AS "c" ON "c"."Id" = "k"."ClientId" ${where} ORDER BY "k"."Id"`, ...values)
        .map((r) => ({ ...machine({ kind: 'client', id: int32(r['Id'], 'Id') }, null, String(r['Name']), String(r['Number'])), client: clientOf(r) }));

/** null: it is gone. */
export const clientMachineById = (db: Db, id: number): ClientMachine | null => clientMachines(db, 'WHERE "k"."Id" = ?', int(id))[0] ?? null;

/** The machines of all clients with this number. */
export const clientMachinesByNumber = (db: Db, number: string): ClientMachine[] => clientMachines(db, 'WHERE "k"."NumberKey" = ?', serialKey(number));

/** The machines of a client. */
export const machinesOfClient = (db: Db, clientId: number): ClientMachine[] => clientMachines(db, 'WHERE "k"."ClientId" = ?', int(clientId));

/** null: it is gone, or its number was removed. */
export function machineOf(db: Db, ref: MachineRef): Machine | null {
    if (ref.kind === 'client') {
        const found = clientMachineById(db, ref.id);
        return found === null ? null : machine(found.ref, null, found.name, found.number);
    }
    const r = get(db, `SELECT "i"."Id", "i"."Name", "u"."SerialNumber" FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId"
        WHERE "u"."Id" = ? AND "u"."RetiredAt" IS NULL`, int(ref.id));
    return r === undefined ? null : machine(ref, int32(r['Id'], 'Id'), String(r['Name']), String(r['SerialNumber']));
}

/** The machine a record is in, or was in: as machineOf names it, else as the record does. null: it is about no machine. */
export const machineText = (db: Db, { installedIn, checkedOutBy }: Pick<RecordRow, 'installedIn' | 'checkedOutBy'>): string | null =>
    (installedIn === null ? null : machineOf(db, installedIn)?.text ?? checkedOutBy);

/** Whether a machine is with a client, by its whereabouts: a client's machine always, also when that client is gone. */
export const withClient = ({ chain, client }: Whereabouts): boolean => client !== null || chain.at(-1)?.ref.kind === 'client';

type Standing = Omit<Whereabouts, 'chain'>;
/** A numbered piece, where it is by its own record, and the machine it is in. */
interface OwnMachine {
    readonly machine: Machine;
    readonly standing: Standing;
    readonly next: MachineRef | null;
}
const FREE: Standing = { state: 'free', holder: null, client: null, location: null, since: null };

/**
 * Maintenance takes pieces by count and does not say which. It has a numbered one without a record of its own for certain when nothing of
 * its item is available, and it cannot be one of those that are out or lost without a number (elsewhere).
 */
export const allInMaintenance = (item: StockItem, elsewhere: boolean): boolean =>
    item.maintenance > 0 && !elsewhere && new Availability(new Map(), []).of(item) === 0;

function standingOf(r: Row): Standing {
    if (r['RecordId'] === null)
        return allInMaintenance(stockItem(r), flag(r['Unknown'])) ? { ...FREE, state: 'maintenance' } : { ...FREE, location: textOrNull(r['Shelf'] ?? r['Location']) };
    if (flag(r['IsLost'])) return { ...FREE, state: 'lost' };
    if (r['Marked'] !== null) {
        const order = orderIn(r);
        return { ...FREE, state: 'check', location: textOrNull(r['CheckName']), ...(order === null ? {} : { order }) };
    }
    // Also of a piece in a machine: it stands when that machine is gone, as an older release shows it
    const serviceId = intOrNull(r['ServiceId'], 'ServiceId');
    return { ...FREE, state: 'out', holder: String(r['CheckedOutBy']), client: clientOf(r), ...(serviceId === null ? {} : { serviceId }), since: String(r['CheckedOutAt']) };
}

/** Numbered pieces by their Id; which: their Ids, as the right side of IN. */
const ownMachines = (db: Db, start: string, which: string, ...values: readonly bigint[]): Map<number, OwnMachine> =>
    new Map(all(db, `${start} SELECT ${ITEM_COLUMNS}, "u"."Id" AS "UnitId", "u"."SerialNumber", "s"."Name" AS "Shelf", "r"."Id" AS "RecordId", "r"."IsLost",
            "r"."CheckedOutBy", "r"."CheckedOutAt", "r"."InstalledInUnitId", "r"."InstalledInClientMachineId", "r"."ServiceId", ${MARK_COLUMNS},
            "c"."Id" AS "ClientId", "c"."FirstName", "c"."LastName",
            CASE WHEN "r"."Id" IS NULL AND "i"."OutForMaintenanceCount" > 0 THEN EXISTS (SELECT 1 FROM "CheckoutRecords" AS "x"
                LEFT JOIN "ItemUnits" AS "n" ON "n"."Id" = "x"."UnitId" AND "n"."RetiredAt" IS NULL
                WHERE "x"."InventoryItemId" = "i"."Id" AND ("x"."CheckedInAt" IS NULL OR "x"."IsLost" <> 0) AND "n"."Id" IS NULL) END AS "Unknown"
        FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId"
        LEFT JOIN "Locations" AS "s" ON "s"."Id" = "u"."LocationId" LEFT JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" AND ${INSIDE}
        ${markJoin('r')} LEFT JOIN "Clients" AS "c" ON "c"."Id" = "r"."ClientId"
        WHERE "u"."RetiredAt" IS NULL AND "u"."Id" IN (${which}) -- any order`, ...values)
        .map((r) => {
            const id = int32(r['UnitId'], 'UnitId'), lost = flag(r['IsLost']);
            return [id, {
                machine: machine({ kind: 'own', id }, int32(r['Id'], 'Id'), String(r['Name']), String(r['SerialNumber'])),
                standing: standingOf(r), next: lost ? null : linkOf(r),
            }];
        }));

/** A time on one record: from when, in which machine, and whether that was at home, in check. */
interface Stay {
    readonly from: string;
    readonly next: MachineRef | null;
    readonly home: boolean;
}
type ClientMachines = (id: number) => ClientMachine | null | undefined;
type StayAt = (unitId: number, at: string | null) => Stay | null | undefined;

/**
 * The records of numbered pieces, each piece read once: the one it was on just before a moment, null: now. undefined: it was on none, null:
 * the piece is gone. What is lost is where it was last, and so was what was written off, until then: its number can be entered again. That its
 * machine or its client is gone by now says nothing.
 */
function staysBefore(db: Db): StayAt {
    const known = new Map<number, readonly (Stay & { readonly start: bigint; readonly end: bigint | null })[] | null>();
    const read = (unitId: number) => (get(db, 'SELECT 1 FROM "ItemUnits" WHERE "Id" = ?', int(unitId)) === undefined ? null
        : all(db, `SELECT "i".*, EXISTS (SELECT 1 FROM "CheckRecords" AS "m" WHERE "m"."CheckoutRecordId" = "i"."Id") AS "InCheck" FROM "CheckoutRecords" AS "i" WHERE "i"."UnitId" = ? ORDER BY "i"."Id"`, int(unitId)).map((r) => ({
            from: String(r['CheckedOutAt']), next: linkOf(r), home: flag(r['InCheck']), start: efTicks(r['CheckedOutAt']),
            end: r['CheckedInAt'] === null || flag(r['IsLost']) ? null : efTicks(r['WrittenOffAt'] ?? r['CheckedInAt']),
        })));
    return (unitId, at) => {
        if (!known.has(unitId)) known.set(unitId, read(unitId));
        const then = at === null ? null : efTicks(at), stays = known.get(unitId)!;
        return stays && stays.find(({ start, end }) => (then === null ? end === null : start < then && (end === null || end >= then)));
    };
}

/**
 * Since when a machine in another one was not at home, free or in check: goes back over its records. Moved from one machine into the next, or from a loan
 * into one, it was never at home, as the new record begins in the moment the old one ends. With which client it was then does not matter
 * here: an answer that ended in between says so itself (move-install.ts).
 */
function awaySince(before: StayAt, ref: MachineRef): string | null {
    // Before at (null: now), down to until; around: the pieces on the way to this one, as a circle can be there. null: it was away all the time
    const back = (unitId: number, at: string | null, until: string | null, around: readonly number[]): string | null => {
        for (;;) {
            const stay = before(unitId, at);
            if (!stay || stay.home) return at;
            const { next, from } = stay, enough = until !== null && efTicks(from) <= efTicks(until);
            if (next?.kind === 'own' && !around.includes(next.id) && before(next.id, at) !== null) {
                const home = back(next.id, at, enough ? until : from, [...around, unitId]);
                if (home !== null) return home;
            }
            if (enough) return null;
            at = from;
        }
    };
    return ref.kind === 'client' ? null : back(ref.id, null, null, []);
}

/** Goes from a machine to the one it is in and so on, by the links, to the first one that is in none, lost or gone. */
function follow(own: ReadonlyMap<number, OwnMachine>, client: ClientMachines, before: StayAt, ref: MachineRef): Whereabouts {
    const chain: Machine[] = [], seen = new Set<number>();
    let standing = FREE;
    for (let next: MachineRef | null = ref; next !== null;) {
        if (next.kind === 'client') {
            const found = client(next.id);
            if (found === null || found === undefined) break;
            const { client: owner, ...rest } = found;
            chain.push(rest);
            standing = { ...FREE, state: 'out', holder: owner?.name ?? null, client: owner };
            break;
        }
        const at: OwnMachine | undefined = seen.has(next.id) ? undefined : own.get(next.id);
        if (at === undefined) break;
        seen.add(next.id);
        chain.push(at.machine);
        ({ standing, next } = at);
    }
    const at = { chain, ...standing };
    return chain.length > 1 && withClient(at) ? { ...at, since: awaySince(before, ref) } : at;
}

/** "up": the Ids of a piece, the first parameter, and of every machine it is in, also over lost ones. UNION, not UNION ALL, ends on a circle. */
const UP = `WITH RECURSIVE "up" ("Id") AS (SELECT CAST(?1 AS BIGINT) UNION SELECT "r"."InstalledInUnitId" FROM "up"
    INNER JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "up"."Id" WHERE "r"."InstalledInUnitId" IS NOT NULL AND ${INSIDE})`;

/** Where a machine is; for a list of parts machineIndex. */
export const whereIs = (db: Db, ref: MachineRef): Whereabouts =>
    follow(ref.kind === 'own' ? ownMachines(db, UP, 'SELECT "Id" FROM "up"', int(ref.id)) : new Map(), (id) => clientMachineById(db, id), staysBefore(db), ref);

/** The Ids of a numbered piece and of every machine it is in, at any depth, also over lost ones: none of them can go into it. */
export const machinesAround = (db: Db, unitId: number): Set<number> => new Set(all(db, `${UP} SELECT "Id" FROM "up" -- any order`, int(unitId)).map((r) => int32(r['Id'], 'Id')));

/**
 * The machine, or the outermost one it is in, also over lost ones, when no record says where that one is. Then it is on the
 * shelf, or it is one of the pieces that are out without a number. null: a record says it.
 */
export function unsaidTop(db: Db, ref: MachineRef): Unit | null {
    if (ref.kind !== 'own') return null;
    const top = [...machinesAround(db, ref.id)].find((id) => openRecordOf(db, id) === null), piece = top === undefined ? null : unitById(db, top);
    return piece === null || piece.retired ? null : piece;
}

/**
 * Whether an installed part is expected back. The answer given when it was installed counts only while its machine is with the
 * client it was given for, and only since that one was last at home: a part that was in there before belongs to the machine. When the
 * client is not known, as an older release leaves it, or that of the machine is gone, only the time decides.
 */
export const comesBack = (record: Pick<RecordRow, 'comesBack' | 'checkedOutAt' | 'installedFor'>, at: Whereabouts): boolean => record.comesBack === true && withClient(at)
    && (at.client === null || record.installedFor === null || record.installedFor === at.client.id)
    && (at.since === null || efTicks(record.checkedOutAt) >= efTicks(at.since));

/** Whether an installed part stays with the client who has its machine. at: where that machine is. */
export const stays = (record: Pick<RecordRow, 'comesBack' | 'checkedOutAt' | 'installedFor'>, at: Whereabouts): boolean => withClient(at) && !comesBack(record, at);

/** Whether the switch is on that asks, for parts that go into a machine with a client, whether they stay there or come back. */
export const asksBack = (db: Db): boolean => isOn(db, 'machines') && read(db, machines.form.ask);

/** Whether parts that go into a machine now need that answer. */
export function needsAnswer(db: Db, where: Where): (ref: MachineRef) => boolean {
    const on = asksBack(db);
    return (ref) => on && withClient(where(ref));
}

/**
 * The same for numbered pieces, by the open or lost record of each, for a list of them: only one that is in a machine is looked for, and
 * that is where its machine is. inCheck: the record is one of a piece in check.
 */
export function pieceNeedsAnswer(db: Db, where: Where): (record: RecordRow | null, inCheck: boolean) => boolean {
    const on = asksBack(db);
    return (record, inCheck) => on && record !== null && !record.isLost && !inCheck
        && (record.installedIn !== null ? withClient(where(record.installedIn)) : record.clientId !== null);
}

const ANY_LINK = `SELECT 1 WHERE EXISTS (SELECT 1 FROM "CheckoutRecords" WHERE "InstalledInUnitId" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "CheckoutRecords" WHERE "InstalledInClientMachineId" IS NOT NULL)`;

/** whereIs for a list: every machine that has or had something in it is read once. */
export function machineIndex(db: Db): Where {
    // Without machines this is all it costs
    if (get(db, ANY_LINK) === undefined) return (ref) => whereIs(db, ref);
    const own = ownMachines(db, '', 'SELECT "InstalledInUnitId" FROM "CheckoutRecords" WHERE "InstalledInUnitId" IS NOT NULL /* any order */');
    const clients = new Map(clientMachines(db, '').map((found) => [found.ref.id, found])), before = staysBefore(db);
    return (ref) => (ref.kind === 'own' && !own.has(ref.id) ? whereIs(db, ref) : follow(own, (id) => clients.get(id), before, ref));
}

/** machineIndex for an answer that may not need it: the machines are read when the first one is asked for. */
export function machinesLater(db: Db): Where {
    let read: Where | null = null;
    return (ref) => (read ??= machineIndex(db))(ref);
}

/** Where a machine is, or was at some moment. */
export type Where = (ref: MachineRef) => Whereabouts;

/**
 * Where the machines are now, for a booking of these items that asks for each of their records and may move the machines
 * meanwhile: each answer stays what it is now. Only a machine that gets its first part afterwards is read when it is asked for.
 */
export function machinesNow(db: Db, items: readonly number[]): Where {
    const read = items.some((id) => installedOf(db, id) > 0) ? machineIndex(db) : (ref: MachineRef) => whereIs(db, ref), known = new Map<string, Whereabouts>();
    return (ref) => {
        const key = `${ref.kind} ${ref.id}`, at = known.get(key) ?? read(ref);
        known.set(key, at);
        return at;
    };
}

/** "in": the numbered pieces in a machine, the first parameter, at any depth, also over lost ones. */
const DOWN = (kind: MachineRef['kind']): string => `WITH RECURSIVE "in" ("Id") AS (
            SELECT "r"."UnitId" FROM "CheckoutRecords" AS "r" WHERE "r"."${LINK[kind]}" = ?1 AND "r"."UnitId" IS NOT NULL AND ${INSIDE}
            UNION SELECT "r"."UnitId" FROM "in" INNER JOIN "CheckoutRecords" AS "r" ON "r"."InstalledInUnitId" = "in"."Id" WHERE "r"."UnitId" IS NOT NULL AND ${INSIDE})`;
const WITHIN = (kind: MachineRef['kind']): string => `("r"."${LINK[kind]}" = ?1 OR "r"."InstalledInUnitId" IN (SELECT "Id" FROM "in")) AND ${INSIDE}`;

/** The records of the parts in a machine, at any depth, with the answer that they come back; the lost ones too, as they can be found. */
export const answersIn = (db: Db, { kind, id }: MachineRef): RecordRow[] =>
    all(db, `${DOWN(kind)} SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."ComesBack" = 1 AND ${WITHIN(kind)} ORDER BY "r"."Id"`, int(id)).map(recordRow);

/** awaySince for a list of records: each machine is looked at once. */
function awaySinces(db: Db): (record: RecordRow) => string | null {
    const before = staysBefore(db), known = new Map<number, string | null>();
    return ({ installedIn: ref }) => {
        if (ref?.kind !== 'own') return null;
        if (!known.has(ref.id)) known.set(ref.id, awaySince(before, ref));
        return known.get(ref.id)!;
    };
}

/** Those in a client's machine whose answer counts. A machine in it that is lost can be found again, so what it has inside counts as if it was. */
export function answersOf(db: Db, { client, ...found }: ClientMachine): RecordRow[] {
    const since = awaySinces(db);
    return answersIn(db, found.ref).filter((record) => comesBack(record, { ...FREE, chain: [found], state: 'out', client, since: since(record) }));
}

/** The Ids of all records of parts whose answer is over as their machine was at home since: only the records of the machines say that. */
export function overAtHome(db: Db): Set<number> {
    const since = awaySinces(db), records = all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."ComesBack" = 1 AND "r"."InstalledInUnitId" IS NOT NULL AND ${INSIDE} -- any order`).map(recordRow);
    return new Set(records.filter((record) => {
        const from = since(record);
        return from !== null && efTicks(record.checkedOutAt) < efTicks(from);
    }).map(({ id }) => id));
}

/** Everything in a machine, at any depth, by name; what is lost is still listed. */
export function partsIn(db: Db, ref: MachineRef): Part[] {
    const where = machinesLater(db);
    const rows = all(db, `${DOWN(ref.kind)}
        SELECT "r"."${LINK[ref.kind]}" = ?1 AS "Direct", "r"."InstalledInUnitId", "r"."InstalledInClientMachineId", "r"."Quantity", "r"."IsLost", "r"."ComesBack", "r"."CheckedOutAt", "r"."InstalledForClientId", "i"."Id", "i"."Name", "u"."Id" AS "UnitId", "u"."SerialNumber"
        FROM "CheckoutRecords" AS "r" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE ${WITHIN(ref.kind)} ORDER BY "r"."Id"`, int(ref.id));
    const seen = new Set(ref.kind === 'own' ? [ref.id] : []);
    const list = (inside: readonly Row[]): Part[] => {
        const parts: Part[] = [], without = new Map<string, number>();
        for (const r of inside) {
            const itemId = int32(r['Id'], 'Id'), name = String(r['Name']), quantity = int32(r['Quantity'], 'Quantity'), lost = flag(r['IsLost']);
            const unitId = intOrNull(r['UnitId'], 'UnitId');
            const back = !lost && flag(r['ComesBack']) && comesBack({ comesBack: true, checkedOutAt: String(r['CheckedOutAt']), installedFor: intOrNull(r['InstalledForClientId'], 'InstalledForClientId') }, where(linkOf(r)!));
            if (unitId === null) {
                const key = `${itemId} ${lost} ${back}`, at = without.get(key);
                if (at === undefined) without.set(key, parts.push({ itemId, name, unit: null, quantity, lost, comesBack: back, parts: [] }) - 1);
                else parts[at] = { ...parts[at]!, quantity: parts[at]!.quantity + quantity };
                continue;
            }
            const again = seen.has(unitId);
            seen.add(unitId);
            parts.push({
                itemId, name, unit: { id: unitId, serialNumber: String(r['SerialNumber']) }, quantity, lost, comesBack: back,
                parts: again ? [] : list(rows.filter((x) => Number(x['InstalledInUnitId']) === unitId)),
            });
        }
        return parts.sort((a, b) => byCulture(a.name, b.name) || byCulture(a.unit?.serialNumber ?? '', b.unit?.serialNumber ?? '') || Number(a.lost) - Number(b.lost) || Number(a.comesBack) - Number(b.comesBack));
    };
    return list(rows.filter((r) => flag(r['Direct'])));
}

/** The pieces directly in a machine: those installed, those lost in it, and the text its records have for it. */
export function countsIn(db: Db, ref: MachineRef): { readonly installed: number; readonly lost: number; readonly text: string } {
    const r = get(db, `SELECT coalesce(sum(CASE WHEN "r"."IsLost" <> 0 THEN 0 ELSE "r"."Quantity" END), 0) AS "Installed",
        coalesce(sum(CASE WHEN "r"."IsLost" <> 0 THEN "r"."Quantity" ELSE 0 END), 0) AS "Lost", max("r"."CheckedOutBy") AS "Text"
        FROM "CheckoutRecords" AS "r" WHERE "r"."${LINK[ref.kind]}" = ? AND ${INSIDE}`, int(ref.id))!;
    return { installed: int32(r['Installed'], 'Installed'), lost: int32(r['Lost'], 'Lost'), text: String(r['Text'] ?? '') };
}

/** How many pieces are directly in a machine, the lost ones too. */
export function partCount(db: Db, ref: MachineRef): number {
    const { installed, lost } = countsIn(db, ref);
    return installed + lost;
}

/** partCount for the numbered pieces of an item, by their Id; one with nothing inside is not in it. */
export const partCounts = (db: Db, item: number): Map<number, number> => new Map(all(db, `SELECT "r"."InstalledInUnitId", sum("r"."Quantity") AS "Parts"
    FROM "CheckoutRecords" AS "r" INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."InstalledInUnitId"
    WHERE "u"."InventoryItemId" = ? AND ${INSIDE} GROUP BY "r"."InstalledInUnitId" -- any order`, int(item))
    .map((r) => [int32(r['InstalledInUnitId'], 'InstalledInUnitId'), int32(r['Parts'], 'Quantity')]));

/** How many pieces are installed in each of these numbered pieces (units: their Ids as JSON); not the lost ones, and one with nothing inside is not in it. */
export const piecesInMachines = (db: Db, units: string): Map<number, number> => new Map(all(db, `SELECT "r"."InstalledInUnitId", sum("r"."Quantity") AS "Parts"
    FROM "CheckoutRecords" AS "r" WHERE "r"."InstalledInUnitId" IN ${idsIn()} AND ${INSTALLED} GROUP BY "r"."InstalledInUnitId" -- any order`, units)
    .map((r) => [int32(r['InstalledInUnitId'], 'InstalledInUnitId'), int32(r['Parts'], 'Quantity')]));

/** The records by which numbered pieces are installed now, of those of these Ids that are. */
export const installedRecords = (db: Db, units: readonly number[]): RecordRow[] => (units.length === 0 ? [] : all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
    WHERE "r"."UnitId" IN ${idsIn()} AND ${INSTALLED} ORDER BY "r"."Id"`, JSON.stringify(units)).map(recordRow));

/** The numbered pieces that are out to a client and have something inside, with their names. */
export const filledWith = (db: Db, clientId: number): Machine[] =>
    all(db, `SELECT "o"."UnitId", "i"."Id", "i"."Name", "u"."SerialNumber" FROM "CheckoutRecords" AS "o"
        INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "o"."UnitId" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId"
        WHERE "o"."ClientId" = ? AND "o"."CheckedInAt" IS NULL AND "o"."IsLost" = 0
            AND EXISTS (SELECT 1 FROM "CheckoutRecords" AS "r" WHERE "r"."InstalledInUnitId" = "o"."UnitId" AND ${INSIDE}) ORDER BY "o"."Id"`, int(clientId))
        .map((r) => machine({ kind: 'own', id: int32(r['UnitId'], 'UnitId') }, int32(r['Id'], 'Id'), String(r['Name']), String(r['SerialNumber'])));

/** How many pieces of an item are installed, in all machines; not the lost ones. */
export const installedOf = (db: Db, item: number): number => int32(get(db, `SELECT coalesce(sum("r"."Quantity"), 0) AS "Pieces" FROM "CheckoutRecords" AS "r"
    WHERE "r"."InventoryItemId" = ? AND ${INSTALLED}`, int(item))!['Pieces'], 'Quantity');

/** Whether something of an item is in a machine, or was until this booking (at: its time): the rows of a list mean what was there before it. */
export const anyInstalled = (db: Db, item: number, at: string): boolean => get(db, `SELECT 1 FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = ?
    AND ("r"."InstalledInUnitId" IS NOT NULL OR "r"."InstalledInClientMachineId" IS NOT NULL) AND "r"."IsLost" = 0 AND ("r"."CheckedInAt" IS NULL OR "r"."CheckedInAt" = ?)`,
int(item), at) !== undefined;

/** How many pieces are installed, by the Id of the item; an item without any is not in it. */
export const installedByItem = (db: Db): Map<number, number> => new Map(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces" FROM "CheckoutRecords" AS "r"
    WHERE ${INSTALLED} GROUP BY "r"."InventoryItemId" -- any order`)
    .map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));

/** The pieces an item counts as checked out, for a refusal: what people have, what is in check, what is installed, and what is set aside, with the numbers of those prepared orders. */
export function checkedOutOf(db: Db, item: { readonly id: number; readonly checkedOut: number }): { out: number; inCheck: number; installed: number; prepared: number; orders: number[] } {
    const aside = setAsideOf(db, item.id), prepared = Math.min(item.checkedOut, aside.reduce((sum, { quantity }) => sum + quantity, 0));
    const inCheck = Math.min(item.checkedOut - prepared, inCheckOf(db, item.id)), installed = Math.min(item.checkedOut - prepared - inCheck, installedOf(db, item.id));
    return { out: item.checkedOut - prepared - inCheck - installed, inCheck, installed, prepared, orders: aside.map(({ order }) => order.id) };
}

/** Joins a checkout record ("i" is its alias) to its machine, whose name and number installedText reads. */
export const INSTALLED_COLUMNS = 'coalesce("mi"."Name", "mc"."Name") AS "MachineName", coalesce("mu"."SerialNumber", "mc"."Number") AS "MachineNumber"';
export const installedJoin = (record: string): string => `LEFT JOIN "ItemUnits" AS "mu" ON "mu"."Id" = "${record}"."InstalledInUnitId" AND "mu"."RetiredAt" IS NULL
    LEFT JOIN "InventoryItems" AS "mi" ON "mi"."Id" = "mu"."InventoryItemId" LEFT JOIN "ClientMachines" AS "mc" ON "mc"."Id" = "${record}"."InstalledInClientMachineId"`;

/** The machine of a row with INSTALLED_COLUMNS, as machineOf names it; null: it is in none, or that one is gone. */
export const installedText = (r: Row): string | null => (r['MachineName'] === null || r['MachineNumber'] === null ? null
    : itemText({ name: String(r['MachineName']) }, { unit: { serialNumber: String(r['MachineNumber']) } }));
