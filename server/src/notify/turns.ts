// Which target the notification sender (sender.ts, #65 step 6) gives a free place to, and which rows its claim after a
// send looks at.
//
// Turns: the target that waited longest for a place goes first. A target whose send ended waits behind every target
// that waits already, so with any number of busy targets the 3 places go round, one send per target per round.
// Targets without an ended send (since the start, or since their entry was let go) wait longest; among them, and among
// targets in the same place, the oldest row goes first.
//
// Heads: the claim after a send does not walk the whole queue (dueRows) but looks at the targets the last tick found
// with a due row, and at those whose send ended since. A target's rows that became due after the tick wait for the
// next tick. The heads of targets that are full, down or paused are not read at all, so the cost of such a claim does
// not grow with the targets that wait for a later retry, nor with the mails that wait for the mail server (one target).
import { dueRow, targetKey, type Delivery, type Window } from '../db/notify-queue.ts';
import type { Db } from '../db/sqlite.ts';

/** Ended targets kept at most; the oldest are let go first, which keeps their order before the others. */
const TURNS_KEPT = 10_000;

export class Turns {
    private readonly last = new Map<string, number>();
    private count = 0;

    /** A send of the target ended: it goes behind every target that waits. */
    ended(key: string): void {
        this.last.delete(key);
        this.last.set(key, ++this.count);
        if (this.last.size > TURNS_KEPT) this.last.delete(this.last.keys().next().value!);
    }

    /** The rows in turn order: the target that waited longest first, then the oldest row. */
    order<T extends Pick<Delivery, 'Id' | 'Channel' | 'Target'>>(rows: readonly T[]): T[] {
        const rank = (d: T): number => this.last.get(targetKey(d.Channel, d.Target)) ?? 0;
        return [...rows].sort((a, b) => rank(a) - rank(b) || a.Id - b.Id);
    }
}

/** One (Channel, Target) the claim after a send may look at, with the Id of its head when it was last read. */
export interface Head {
    readonly Channel: string;
    readonly Target: string;
    Id: number;
    /** Its rows changed (a claim, a drop, a send that ended): the head is read again before it is ordered. */
    stale: boolean;
}

export class Heads {
    private readonly heads = new Map<string, Head>();
    private static pair = (channel: string, target: string): string => JSON.stringify([channel, target]);

    /** The tick's look found these due heads (each target without a send in flight). */
    reset(rows: readonly Delivery[]): void {
        this.heads.clear();
        for (const d of rows) this.heads.set(Heads.pair(d.Channel, d.Target), { Channel: d.Channel, Target: d.Target, Id: d.Id, stale: false });
    }

    /** The rows of this (Channel, Target) changed: its head is read again when it is next looked at. */
    touch(channel: string, target: string): void {
        const key = Heads.pair(channel, target);
        const head = this.heads.get(key);
        if (head === undefined) this.heads.set(key, { Channel: channel, Target: target, Id: Number.MAX_SAFE_INTEGER, stale: true });
        else head.stale = true;
    }

    /** It has no due row now. */
    drop(head: Head): void {
        this.heads.delete(Heads.pair(head.Channel, head.Target));
    }

    /** The heads of the targets `open` lets in (not full, not down or paused), stale ones read again, in turn order. */
    open(db: Db, w: Window, open: (key: string) => boolean, turns: Turns): Head[] {
        const out: Head[] = [];
        for (const head of this.heads.values()) {
            if (!open(targetKey(head.Channel, head.Target))) continue;
            if (head.stale) {
                const d = dueRow(db, w, head.Channel, head.Target);
                if (d === undefined) {
                    this.drop(head);
                    continue;
                }
                head.Id = d.Id;
                head.stale = false;
            }
            out.push(head);
        }
        return turns.order(out);
    }
}
