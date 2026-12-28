// Where the free numbered pieces of an item (#10) can be, when others of it are out, installed or lost without a number (#11). This
// is the one place that decides it, for every booking and for what the pages say.
//
// A way the item can be put together: every active piece without an open record of its own is at one place, that is there (on the
// shelf or in maintenance, which takes pieces by count, so nobody can say which), or one of the pieces of a record without a number.
// No place holds more than its quantity. A piece can be on a record only if it did not come back since that began, and if
//   the record is from before the piece got its number, and nothing was said about it since: it has no shelf of its own, and whoever
//   entered the number did not say that it is on no checkout; or
//   it is of a kit from after that, as kits take pieces by count.
// So a piece is certainly at a place when it is there in every such way. That is a matching of pieces to places (matching.ts): one is
// looked for, and then what can change places in it. Equal pieces are taken together.
//
// Pieces that go from a loan or a kit into check or a machine, or from there on, get a new record, and nobody says which pieces they
// were. So a piece can be on the new record when it could be on the one that ended then, however long ago the first of them began.
//
// An older release, or a hand, can leave a file that cannot be put together so. Then a piece can be on every record it did not come
// back from since, wherever the others are, so it is asked for. Only a piece that came back since the last of them began is there.
import { all, int, type Db, type Value } from '../db/db.ts';
import { flag, intOrNull, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { int32, type StockItem as CountedItem } from './items.ts';
import { circles, fill, missingOf, put, REST, slot, type Kind, type Slot } from './matching.ts';
import { machinesAround } from './machines.ts';
import { RecordChoice } from './record-choice.ts';
import { NOT_OUT, stillOutSince, UNIT_LOG } from './units.ts';

/** What the rows of a list say about the places of an item. */
export interface Said {
    /** The pieces with a row of their own */
    readonly listed: ReadonlySet<number>;
    /** Of those whose row names a place: the records it stands for; none: there. */
    readonly at: ReadonlyMap<number, readonly number[]>;
    /** How many pieces rows without a number take from a record, or from there (0): not those of the list. */
    readonly taken: ReadonlyMap<number, number>;
}
const NOTHING: Said = { listed: new Set(), at: new Map(), taken: new Map() };

/** Every place a free piece can be. */
export interface Possible {
    readonly there: boolean;
    /** The open records without a number, by Id */
    readonly records: readonly number[];
    /** It can be one of those that are lost. */
    readonly lost: readonly number[];
}

/** When pieces left the shelf */
interface Start { readonly since: string; readonly kit: boolean }
/** starts: its own, and those of the records its pieces were on before. */
interface Loan extends Start { readonly id: number; readonly quantity: number; readonly lost: boolean; readonly inside: number | null; readonly starts: readonly Start[] }
interface Piece { readonly id: number; readonly serial: string; readonly created: string; readonly back: string | null; readonly own: boolean }

/** loan: null for the shelf and maintenance, undefined for nowhere. others: not for the pieces of the list. */
interface Place { readonly loan: Loan | null | undefined; readonly others: boolean }

/** Behind the column of the item: one of them, or those of a list. The value of either is the first one of the statement. */
const ONE = '= ?1', SEVERAL = `IN ${idsIn('?1')}`;
/** Rows by the Id of their item, in their order. */
type OfItem<T> = ReadonlyMap<number, readonly T[]>;

function byItem<T>(rows: Iterable<readonly [item: number, of: T]>): Map<number, T[]> {
    const found = new Map<number, T[]>();
    for (const [item, of] of rows) {
        const same = found.get(item);
        if (same === undefined) found.set(item, [of]);
        else same.push(of);
    }
    return found;
}

/** The records without a number that ended when another one of these items began: if it was one of the same item, their pieces went on to it. By item and the time of that. */
function wentOn(db: Db, is: string, items: Value): Map<string, (Start & { readonly id: number })[]> {
    const found = new Map<string, (Start & { readonly id: number })[]>();
    for (const r of all(db, `SELECT "r"."Id", "r"."InventoryItemId", "r"."CheckedOutAt", "r"."CheckedInAt", "r"."KitCheckoutId" FROM "CheckoutRecords" AS "r"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE "r"."InventoryItemId" ${is} AND "r"."IsLost" = 0 AND "r"."WrittenOffAt" IS NULL AND "u"."Id" IS NULL
            AND "r"."CheckedInAt" IN (SELECT "CheckedOutAt" FROM "CheckoutRecords" WHERE "InventoryItemId" ${is}) ORDER BY "r"."Id"`, items)) {
        const at = `${String(r['InventoryItemId'])} ${String(r['CheckedInAt'])}`, ended = { id: int32(r['Id'], 'Id'), since: String(r['CheckedOutAt']), kit: r['KitCheckoutId'] !== null };
        const same = found.get(at);
        if (same === undefined) found.set(at, [ended]);
        else same.push(ended);
    }
    return found;
}

/** What is out, installed or lost without a number, the oldest first; not what was written off, as only a piece that had none can be. */
function loansOf(db: Db, is: string, items: Value): OfItem<Loan> {
    const rows = all(db, `SELECT "r"."Id", "r"."InventoryItemId", "r"."Quantity", "r"."CheckedOutAt", "r"."KitCheckoutId", "r"."IsLost", "r"."InstalledInUnitId"
        FROM "CheckoutRecords" AS "r" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE "r"."InventoryItemId" ${is} AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) AND "u"."Id" IS NULL ORDER BY "r"."CheckedOutAt", "r"."Id"`, items);
    if (rows.length === 0) return new Map();
    const before = wentOn(db, is, items);
    return byItem(rows.map((r) => {
        const item = int32(r['InventoryItemId'], 'InventoryItemId'), id = int32(r['Id'], 'Id'), first = { id, since: String(r['CheckedOutAt']), kit: r['KitCheckoutId'] !== null }, chain = new Map([[id, first]]);
        for (const one of chain.values()) for (const ended of before.get(`${item} ${one.since}`) ?? []) if (ended.id < one.id) chain.set(ended.id, ended);
        return [item, { ...first, quantity: int32(r['Quantity'], 'Quantity'), lost: flag(r['IsLost']), inside: intOrNull(r['InstalledInUnitId'], 'InstalledInUnitId'), starts: [...chain.values()] }];
    }));
}

/** The pieces that are not out, in check, installed or lost, as far as their records say, and when each last came back. */
const freeOf = (db: Db, is: string, items: Value): OfItem<Piece> => byItem(all(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."CreatedAt", "l"."Id" AS "Own", max("r"."CheckedInAt") AS "Back"
    FROM "ItemUnits" AS "u" LEFT JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "u"."LocationId"
    WHERE "u"."InventoryItemId" ${is} AND "u"."RetiredAt" IS NULL
    GROUP BY "u"."Id", "l"."Id" HAVING max(CASE WHEN "r"."Id" IS NOT NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) THEN 1 ELSE 0 END) = 0 ORDER BY "u"."Id"`, items).map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'),
    { id: int32(r['Id'], 'Id'), serial: String(r['SerialNumber']), created: String(r['CreatedAt']), back: textOrNull(r['Back']), own: r['Own'] !== null }]));

/** The pieces of which was said that they are on no checkout when they got their number: the log line of that booking has the same time. */
function saidNotOut(db: Db, is: string, items: Value, pieces: OfItem<Piece>): ReadonlySet<number> {
    const said = new Map<string, string[]>(), found = new Set<number>();
    for (const r of all(db, `SELECT "Timestamp", "EntityId", "Details" FROM "ActivityLogs" WHERE "Timestamp" IN (SELECT "CreatedAt" FROM "ItemUnits" WHERE "InventoryItemId" ${is})
        AND "EntityType" = 'InventoryItem' AND "EntityId" ${is} AND "Action" IN (?2, ?3) -- any order`, items, UNIT_LOG.added, UNIT_LOG.restored)) {
        const at = `${String(r['EntityId'])} ${String(r['Timestamp'])}`, text = String(r['Details']);
        if (text.endsWith(NOT_OUT)) said.set(at, [...said.get(at) ?? [], text]);
    }
    // A number can have quotes in it, so it is looked for and not cut out
    for (const [item, of] of pieces) for (const { id, created, serial } of of)
        if (said.get(`${item} ${created}`)?.some((text) => text.includes(`serial number '${serial}' to '`)) === true) found.add(id);
    return found;
}

/** The pieces that cannot be on a record because the machine it is in is this piece, or inside it. */
function insideItself(db: Db, loans: readonly Loan[], pieces: readonly Piece[]): ReadonlyMap<number, ReadonlySet<number>> {
    const free = new Set(pieces.map(({ id }) => id)), found = new Map<number, ReadonlySet<number>>();
    for (const { inside } of loans) if (inside !== null && !found.has(inside)) found.set(inside, new Set([...machinesAround(db, inside)].filter((id) => free.has(id))));
    return found;
}

/** What the rows of an item say: its loans, its free pieces, and what is known about these. */
interface Facts { readonly loans: readonly Loan[]; readonly pieces: readonly Piece[]; readonly itself: ReadonlyMap<number, ReadonlySet<number>>; readonly notOut: ReadonlySet<number> }

/** The same few statements for one item and for several; the machines something is in are looked at one by one. */
function* factsOf(db: Db, is: string, items: Value, itemIds: Iterable<number>): Generator<Facts> {
    const loans = loansOf(db, is, items), pieces: OfItem<Piece> = loans.size === 0 ? new Map() : freeOf(db, is, items), notOut = pieces.size === 0 ? new Set<number>() : saidNotOut(db, is, items, pieces);
    for (const id of itemIds) {
        const out = loans.get(id) ?? [], free = out.length === 0 ? [] : pieces.get(id) ?? [];
        yield { loans: out, pieces: free, itself: insideItself(db, out, free), notOut };
    }
}

const factsOfOne = (db: Db, itemId: number): Facts => factsOf(db, ONE, int(itemId), [itemId]).next().value as Facts;

/** Each piece as one of its kind. strict: with the rules about when it got its number. */
function kindsOf(pieces: readonly Piece[], loans: readonly Loan[], places: readonly Slot<Place>[], said: Said, notOut: ReadonlySet<number>,
    itself: ReadonlyMap<number, ReadonlySet<number>>, strict: boolean): Map<number, Kind<Place>> {
    const kinds = new Map<string, Kind<Place>>(), found = new Map<number, Kind<Place>>(), machines = new Set([...itself.values()].flatMap((ids) => [...ids]));
    const starts = loans.flatMap((loan) => loan.starts.map(({ since, kit }) => ({ since, kit, loan }))).sort((a, b) => (a.since < b.since ? -1 : Number(a.since > b.since)));
    /** How many starts are before, or until, this time */
    const count = (time: string, until: boolean): number => {
        let from = 0, to = starts.length;
        while (from < to) {
            const middle = (from + to) >> 1, { since } = starts[middle]!;
            if (since < time || (until && since === time)) from = middle + 1;
            else to = middle;
        }
        return from;
    };
    for (const piece of pieces) {
        const { id, back, created } = piece, at = said.at.get(id), listed = said.listed.has(id), before = !piece.own && !notOut.has(id), first = count(back ?? '', true);
        // Pieces that differ only in times between which nothing began are equal
        const key = [first, count(created, false), count(created, true), before, listed, machines.has(id) ? id : 0, at === undefined ? 'any' : `at ${at.join()}`].join(' ');
        let kind = kinds.get(key);
        if (kind === undefined) {
            const after = starts.slice(first).filter(({ loan: { inside } }) => inside === null || !itself.get(inside)!.has(id));
            const known = after.filter(({ since, kit }) => (since < created ? before : kit && since > created));
            // What a row says holds also when the rules do not know it
            const may = new Set((at === undefined ? (strict ? known : after)
                : [known, after, starts].map((of) => of.filter(({ loan }) => at.includes(loan.id))).find((of) => of.length > 0) ?? []).map(({ loan }) => loan));
            kind = { no: 0, count: 0, slots: places.filter(({ place: { loan, others } }) => !(others && listed) && (loan ? may.has(loan) : at === undefined || at.length === 0)) };
            kinds.set(key, kind);
        }
        kind.count++;
        found.set(id, kind);
    }
    return found;
}

function possible(at: readonly (Loan | null)[]): Possible {
    const ids = (lost: boolean): number[] => [...new Set(at.flatMap((loan) => (loan !== null && loan.lost === lost ? [loan.id] : [])))];
    return { there: at.includes(null), records: ids(false), lost: ids(true) };
}

type Records = RecordChoice<Kind<Place>>;
type CountedOnly = CountedItem & Pick<StockItem, 'members'>;

/** The free pieces of an item, and every place each of them can be at. */
export class FreePlaces {
    private readonly kinds: ReadonlyMap<number, Kind<Place>>;
    private readonly slots: readonly Slot<Place>[];
    private readonly parts: Int32Array;
    /** Every piece has a place. */
    private readonly isSound: boolean;
    /** Every piece has one by the rules. Else nothing is certain. */
    readonly isByRules: boolean;
    private readonly groups = new Map<number, Records>();
    /** What of() said of a kind: its places never change. */
    private readonly known = new Map<Kind<Place>, Possible>();

    /** strict: only by the rules (true), or only as a file is read that breaks them (false); else the first that fits. facts: when they were read with those of other items. */
    constructor(db: Db, item: CountedOnly, said: Said = NOTHING, strict?: boolean, facts?: Facts) {
        const { loans, pieces, itself, notOut } = facts ?? factsOfOne(db, item.id);
        const places = (): Slot<Place>[] => [null, ...loans].flatMap((loan) => {
            const room = loan === null ? availableOf(item) + item.maintenance : loan.quantity, taken = Math.min(room, said.taken.get(loan?.id ?? 0) ?? 0);
            return [slot({ loan, others: false }, room - taken), ...(taken > 0 ? [slot({ loan, others: true }, taken)] : [])];
        });
        let slots = places(), of = kindsOf(pieces, loans, slots, said, notOut, itself, strict !== false), missing = fill(new Set(of.values())), isStrict = strict !== false;
        if (missing > 0 && strict === undefined) {
            isStrict = false;
            slots = places();
            of = kindsOf(pieces, loans, slots, said, notOut, itself, false);
            missing = fill(new Set(of.values()));
        }
        this.isByRules = isStrict && missing === 0;
        this.isSound = missing === 0;
        const kinds = [...new Set(of.values())];
        if (missing > 0) {
            const nowhere = slot<Place>({ loan: undefined, others: false }, missing);
            for (const kind of kinds) {
                const left = missingOf(kind);
                kind.slots.push(nowhere);
                if (left > 0) put(nowhere, kind, left);
            }
            slots.push(nowhere);
        }
        [...kinds, ...slots].forEach((node, i) => void (node.no = i + 1));
        [this.kinds, this.slots, this.parts] = [of, slots, circles(kinds, slots, slots.filter(({ place }) => place.loan !== undefined))];
    }

    private slotsOf(kind: Kind<Place>): readonly Slot<Place>[] {
        return kind.slots.filter((at) => this.parts[at.no] === this.parts[kind.no] || at.held.has(kind));
    }

    /** Where this piece can be. One that has no place counts as there: booked from the shelf it is refused, as nothing is left there. */
    of(piece: number): Possible {
        const kind = this.kinds.get(piece);
        if (kind === undefined) return possible([null]);
        const known = this.known.get(kind);
        if (known !== undefined) return known;
        const at = this.isByRules ? this.slotsOf(kind) : kind.slots.filter(({ place }) => place.loan !== undefined);
        const found = possible(at.length === 0 ? [null] : at.map(({ place }) => place.loan ?? null));
        this.known.set(kind, found);
        return found;
    }

    /** Where a piece without a number can be. */
    withoutNumber(): Possible {
        const rest = this.parts[REST.no], places = this.slots.filter(({ no, used, room }) => !this.isByRules || used < room || (rest !== 0 && this.parts[no] === rest));
        return possible(places.flatMap(({ place: { loan } }) => (loan === undefined ? [] : [loan])));
    }

    /** The machines this piece can be in, null for any other place; none: the item cannot be put together. */
    machines(piece: number): (number | null)[] {
        const kind = this.kinds.get(piece);
        return !this.isSound ? [] : kind === undefined ? [null] : this.slotsOf(kind).map(({ place }) => place.loan?.inside ?? null);
    }

    /** The records of one group and the pieces that may be on them. */
    private choice(records: readonly number[]): Records {
        const key = Math.min(...records), known = this.groups.get(key);
        if (known !== undefined) return known;
        const rooms = new Map<number, number>(), wanted = new Set(records);
        for (const { place: { loan }, room } of this.slots) if (loan && wanted.has(loan.id)) rooms.set(loan.id, (rooms.get(loan.id) ?? 0) + room);
        const made: Records = new RecordChoice(rooms, [...new Set(this.kinds.values())].map((kind) =>
            [kind, kind.count, [...new Set(kind.slots.flatMap(({ place: { loan } }) => (loan && wanted.has(loan.id) ? [loan.id] : [])))]] as const));
        this.groups.set(key, made);
        return made;
    }

    /**
     * Gives a piece one of these records for good, of the group it is in: one that the others can do without, if there is one
     * (record-choice.ts). null: there is none. wanted: only one of these, unless the others need them. group: every record of that group.
     */
    settle(piece: number, records: readonly number[], wanted: readonly number[], group: readonly number[]): number | null {
        const kind = this.kinds.get(piece);
        if (kind === undefined || records.length === 0) return null;
        let id: number | null = records[0]!;
        if (group.length > 1) {
            const choice = this.choice(group);
            choice.without(kind);
            id = choice.best(records, wanted);
            if (id !== null) choice.take(id);
        }
        kind.count--;
        return id;
    }

    /** The record for a piece that is none of these and gets its number now; as for settle. */
    chosen(records: readonly number[], wanted: readonly number[], group: readonly number[]): number | null {
        return records.length < 2 ? records[0] ?? null : this.choice(group).best(records, wanted);
    }

    /** How many pieces to take from each record of a group when so many of it go that have no number: in this order, but so that every numbered one can still be where it was. */
    leaving(records: readonly number[], quantity: number): Map<number, number> {
        const choice = this.choice(records), left = new Map(records.map((id) => [id, this.slots.find(({ place }) => place.loan?.id === id)!.room])), parts = new Map<number, number>();
        for (let more = quantity; more > 0;) {
            const id = choice.best(records.filter((record) => left.get(record)! > 0))!, n = Math.min(more, left.get(id)!, choice.spare(id));
            choice.take(id, n);
            left.set(id, left.get(id)! - n);
            parts.set(id, (parts.get(id) ?? 0) + n);
            more -= n;
        }
        return parts;
    }
}

/** The same for several items, read together: one after the other, so that the caller can leave the event loop free in between. */
export function* freePlacesOf<T extends CountedOnly>(db: Db, items: readonly T[]): Generator<readonly [T, FreePlaces]> {
    const ids = items.map(({ id }) => id), facts = factsOf(db, SEVERAL, JSON.stringify(ids), ids);
    for (const item of items) yield [item, new FreePlaces(db, item, NOTHING, undefined, facts.next().value as Facts)];
}

/** Whether every free piece of an item has a place by the rules. */
export const allFit = (db: Db, item: StockItem): boolean => new FreePlaces(db, item, NOTHING, true).isByRules;

/** Whether what was said about some pieces cannot be so: without it every numbered piece has a place, with it one has none. places: with all that was said. */
export const cannotBe = (db: Db, item: StockItem, places: FreePlaces, said: Pick<Said, 'listed' | 'at'>): boolean =>
    said.at.size > 0 && !places.isByRules && allFit(db, item) && !new FreePlaces(db, item, { ...said, taken: NOTHING.taken }, true).isByRules;
