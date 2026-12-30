// What the reads say about the seal of a piece (#460, read only): on the piece itself (sealJson), in short on a row that names it (sealMark), and on
// the record it is out with (returnsJsonOf). None of it is there while the module is off, or on a piece that was never sealed.
import type { Db } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import type { Json } from '../lib/dotnet-json.ts';
import type { RecordRow } from './dto.ts';
import { endedDuring, sealOf, sealsOfItem, sealsOfPieces, sealsOn, type Seal, type SealNow } from './seal-read.ts';
import { canBeIntact, canBeWrong } from './seals.ts';

type SealMember = { readonly seal?: Json };

/** The piece goes to a check place when it comes back, as its seal ended while it was away. */
const goesToCheck = (seal: SealNow, record: RecordRow | null, isMarked: boolean): { readonly mustCheck?: true } =>
    (record !== null && !record.isLost && !isMarked && endedDuring(seal, record) ? { mustCheck: true } : {});

/** A seal by itself: its number, when it was put on and last looked at, and how it ended. */
const named = ({ id, number, sealedAt, sealedBy, lookedAt, lookedBy, endedAt, endedBy, outcome }: Seal): { readonly [name: string]: Json } => ({
    id, number, sealedAt: apiDate(sealedAt), sealedBy, lookedAt: apiDate(lookedAt), lookedBy,
    ...(endedAt === null ? {} : { endedAt: apiDate(endedAt), endedBy, outcome }),
});

/** Every seal of a piece as they are listed; valid: it is on the piece now. */
export const sealsJson = (seals: readonly Seal[], current: number | null): Json => seals.map((seal) => ({ ...named(seal), ...(seal.id === current ? { valid: true } : {}) }));

/**
 * The seal of a piece and what can be done with it: canTakeBack, that the last answer or the number itself was wrong, only for a few minutes; mustCheck
 * as goesToCheck.
 */
function withRights(db: Db, seal: SealNow, record: RecordRow | null, isMarked: boolean, now: number | undefined): SealMember {
    const at = now === undefined ? null : new Date(now), canTakeBack = at !== null && (canBeIntact(db, seal, at) || canBeWrong(db, seal, at));
    return {
        seal: { ...named(seal), state: seal.state, ...(canTakeBack ? { canTakeBack } : {}), ...goesToCheck(seal, record, isMarked) },
    };
}

/** The same as an answer right after a booking: whether the piece is away is not said. */
export const sealAnswer = (db: Db, seal: SealNow, now: Date): Json => withRights(db, seal, null, false, now.getTime()).seal!;

/** The seal of one piece. record: the open one it is on; isMarked: it is in check or set aside. now: without it, canTakeBack is left out. */
export function sealJson(db: Db, unitId: number, record: RecordRow | null, isMarked: boolean, now: number | undefined): SealMember {
    const seal = sealsOn(db) ? sealOf(db, unitId) : null;
    return seal === null ? {} : withRights(db, seal, record, isMarked, now);
}

/** The same for every piece of an item: one statement for all of them. */
export function sealsJsonOf(db: Db, itemId: number, now: number | undefined): (unitId: number, record: RecordRow | null, isMarked: boolean) => SealMember {
    const seals = sealsOn(db) ? sealsOfItem(db, itemId) : new Map<number, SealNow>();
    return (unitId, record, isMarked) => {
        const seal = seals.get(unitId);
        return seal === undefined ? {} : withRights(db, seal, record, isMarked, now);
    };
}

/** The same for pieces that are in check, of whatever item: one statement for all of them. */
export function sealsJsonIn(db: Db, unitIds: readonly number[], now: number | undefined): (unitId: number) => SealMember {
    const seals = sealsOn(db) ? sealsOfPieces(db, unitIds) : new Map<number, SealNow>();
    return (unitId) => {
        const seal = seals.get(unitId);
        return seal === undefined ? {} : withRights(db, seal, null, true, now);
    };
}

/** Whether these open records of an item, those with a piece, send it to a check place at its return: one statement for all of them. */
export function returnsJsonOf(db: Db, itemId: number, records: readonly RecordRow[]): (record: RecordRow, isMarked: boolean) => { readonly mustCheck?: true } {
    const seals = records.some(({ unit }) => unit !== null) && sealsOn(db) ? sealsOfItem(db, itemId) : new Map<number, SealNow>();
    return (record, isMarked) => {
        const seal = record.unit === null ? undefined : seals.get(record.unit.id);
        return seal === undefined ? {} : goesToCheck(seal, record, isMarked);
    };
}

/** What a row says of a piece it names. */
export function sealMark(db: Db, unitId: number): SealMember {
    const seal = sealsOn(db) ? sealOf(db, unitId) : null;
    return seal === null ? {} : { seal: { number: seal.number, state: seal.state, ...(seal.outcome === null ? {} : { outcome: seal.outcome }) } };
}
