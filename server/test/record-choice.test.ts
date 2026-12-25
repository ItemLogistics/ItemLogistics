// Which record of a group ends when one of its pieces goes (#11, src/stock/record-choice.ts), against a slow program that tries every
// set of numbered pieces: whatever can be in the group together with the one that goes still can be there without that record.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecordChoice } from '../src/stock/record-choice.ts';

/** Whether all these pieces, each with the records it can be on, have a place at the same time. */
function fits(pieces: readonly (readonly number[])[], room: readonly number[]): boolean {
    const [first, ...others] = pieces;
    return first === undefined || first.some((i) => room[i]! > 0 && fits(others, room.map((n, k) => (k === i ? n - 1 : n))));
}
const without = (room: readonly number[], i: number): number[] => room.map((n, k) => (k === i ? n - 1 : n));

/** The records that can go, if one of these goes: every set of the others that fits when any of them went fits when this one did. */
const right = (going: readonly number[], others: readonly (readonly number[])[], room: readonly number[]): number[] => {
    const left = going.filter((i) => room[i]! > 0), sets = Array.from({ length: 2 ** others.length }, (_, bits) => others.filter((_o, k) => (bits >> k) % 2 === 1));
    const together = sets.filter((set) => left.some((i) => fits(set, without(room, i))));
    return left.filter((i) => together.every((set) => fits(set, without(room, i))));
};

test('the record that goes takes its place from nobody, whenever there is one like that; several one after the other', () => {
    let state = 77, none = 0, late = 0;
    const pick = (below: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % below; };
    for (let run = 0; run < 4000; run++) {
        let room = Array.from({ length: 1 + pick(4) }, (): number => (pick(4) === 0 ? 2 : 1));
        const some = (): number[] => room.map((_, i) => i).filter(() => pick(2) === 0);
        // Some of the pieces are equal, and a kind may have none that goes
        const kinds = Array.from({ length: pick(5) }, () => ({ on: some(), count: 1 + Number(pick(4) === 0) })), others = kinds.map(({ count }) => count);
        const choice = new RecordChoice(new Map(room.map((n, i) => [i + 10, n])), kinds.map(({ on, count }, k) => [k, count, on.map((i) => i + 10)] as const));
        for (let goes = 0; goes < 3; goes++) {
            // One of the numbered pieces, or one without a number, which can be on every record
            const who = pick(2) === 0 ? kinds.findIndex(({ on }, k) => others[k]! > 0 && on.some((i) => room[i]! > 0)) : -1, on = who < 0 ? room.map((_, i) => i) : kinds[who]!.on;
            if (who >= 0) {
                choice.without(who);
                others[who]!--;
            }
            const can = right(on, kinds.flatMap(({ on: may }, k) => Array.from({ length: others[k]! }, () => may)), room), found = choice.best(on.map((i) => i + 10));
            if (on.every((i) => room[i] === 0)) {
                assert.equal(found, null);
                break;
            }
            if (can.length === 0) none++;
            else assert.ok(can.includes(found! - 10), JSON.stringify({ run, goes, room, kinds, others, on, can, found }));
            if (can.length > 0 && !can.includes(on.find((i) => room[i]! > 0)!)) late++;
            choice.take(found!);
            room = without(room, found! - 10);
        }
    }
    assert.ok(none > 20 && late > 200, `${none} without such a record, ${late} where it is not the first`);
});

test('many of a record at once, those that are wanted first, and none when nothing is left', () => {
    const choice = new RecordChoice(new Map([[1, 1_000_000], [2, 5]]), [['a', 3, [1]], ['b', 1, [2]]]);
    assert.deepEqual([choice.best([1, 2]), choice.spare(1), choice.spare(2)], [1, 999_997, 4]);
    choice.take(1, 999_997);
    assert.deepEqual([choice.best([1, 2]), choice.best([1, 2], [1]), choice.spare(1)], [2, 2, 1]);
    choice.take(2, 4);
    assert.equal(choice.best([1, 2]), 1);
    for (const record of [1, 1, 1, 2]) choice.take(record);
    assert.equal(choice.best([1, 2]), null);
});
