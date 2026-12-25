// Which record of a group ends when one of its pieces goes (#11). Nobody can tell the records of a group apart (groups.ts), but each began
// at its own time, and a numbered piece can only be on some of them (unit-places.ts). So the wrong one could leave a piece no record in
// the group, though it is still there. A record can go when whatever set of numbered pieces can be there together with the one that
// goes still can be there without that record. As many of the pieces as possible are put on the records, and kept so while records
// go. Then a record can go when
//   there is room on it, or what is on it can move on to one with room; or
//   whatever can be on it can also be on every other record that could go; or
//   there is no set of records without another one that could go, but with this one, that pieces which can only be there fill.
// Only for a number that was removed and entered again can there be no such record. Then it is the first one.

/** With more records in question the last way is not looked for: it would take too long. */
const EXACT = 30;

interface Kind {
    /** How many of its pieces are on no record */
    left: number;
    /** The records it can be on, by their index, and the same as one mark for each */
    readonly on: readonly number[];
    readonly may: Uint8Array;
    /** How many are on which */
    readonly held: Map<number, number>;
}

export class RecordChoice<K> {
    private readonly index: ReadonlyMap<number, number>;
    private readonly room: number[];
    private readonly used: number[];
    private readonly holds: readonly Set<Kind>[];
    private readonly kinds = new Map<K, Kind>();

    /** records: how many pieces each has. pieces: kinds of numbered ones, how many are equal, and the records they can be on. */
    constructor(records: ReadonlyMap<number, number>, pieces: Iterable<readonly [K, number, readonly number[]]>) {
        this.index = new Map([...records.keys()].map((id, i) => [id, i]));
        this.room = [...records.values()];
        this.used = this.room.map(() => 0);
        this.holds = this.room.map(() => new Set());
        for (const [name, count, ids] of pieces) if (ids.length > 0) {
            const on = ids.map((id) => this.index.get(id)!), may = new Uint8Array(this.room.length);
            for (const i of on) may[i] = 1;
            this.kinds.set(name, { left: count, on, may, held: new Map() });
        }
        // Those with the fewest records first, so that hardly one has to move
        for (const kind of [...this.kinds.values()].sort((a, b) => a.on.length - b.on.length)) {
            for (const i of kind.on) this.put(kind, i, Math.min(kind.left, this.room[i]! - this.used[i]!));
            while (kind.left > 0 && this.moveIn(kind));
        }
    }

    /** Pieces of a kind go on a record, or off it when n is less than 0. */
    private put(kind: Kind, i: number, n: number): void {
        const now = (kind.held.get(i) ?? 0) + n;
        if (now === 0) {
            kind.held.delete(i);
            this.holds[i]!.delete(kind);
        } else {
            kind.held.set(i, now);
            this.holds[i]!.add(kind);
        }
        this.used[i]! += n;
        kind.left -= n;
    }

    /** The records that can be reached from some by moving on what is there; from: where each was reached from, and by which kind. It ends at one with room (free). */
    private reach(starts: readonly number[], seen: Uint8Array, start: Kind | null = null): { free: number | null; from: Map<number, readonly [number, Kind]> } {
        const from = new Map<number, readonly [number, Kind]>(), queue = [...starts], moved = new Set<Kind>();
        const next = (kind: Kind, at: number): void => {
            if (moved.has(kind)) return;
            moved.add(kind);
            for (const i of kind.on) if (seen[i] === 0) {
                seen[i] = 1;
                from.set(i, [at, kind]);
                queue.push(i);
            }
        };
        for (const i of starts) seen[i] = 1;
        if (start !== null) next(start, -1);
        for (const i of queue) {
            if (this.used[i]! < this.room[i]!) return { free: i, from };
            for (const kind of this.holds[i]!) next(kind, i);
        }
        return { free: null, from };
    }

    /** One piece along each step of a way to a record with room; the first step is from none (-1) or leaves the record it starts at. */
    private move(free: number, from: ReadonlyMap<number, readonly [number, Kind]>): void {
        for (let to = free, step = from.get(to); step !== undefined; step = from.get(to)) {
            const [was, kind] = step;
            this.put(kind, to, 1);
            if (was >= 0) this.put(kind, was, -1);
            to = was;
        }
    }

    /** One more piece of a kind gets a record; false: there is no room for it. */
    private moveIn(kind: Kind): boolean {
        const { free, from } = this.reach([], new Uint8Array(this.room.length), kind);
        if (free === null) return false;
        this.move(free, from);
        return true;
    }

    /** One of these pieces is none of the others any more. */
    without(name: K): void {
        const kind = this.kinds.get(name);
        if (kind === undefined) return;
        const at = kind.left > 0 ? undefined : kind.held.keys().next().value;
        kind.left--;
        if (at === undefined) return;
        this.put(kind, at, -1);
        const waiting = [...this.kinds.values()].filter(({ left }) => left > 0), next = waiting.find(({ may }) => may[at] === 1);
        if (next !== undefined) this.put(next, at, 1);
        else for (const other of waiting) if (this.moveIn(other)) return;
    }

    /**
     * One of the records a piece can be on, that can go: the first, or the last, as the fewest others can be on the newest, or any other.
     * If none can, the first. wanted: only one of these, unless none of them can. null: nothing is left on any.
     */
    best(records: readonly number[], wanted: readonly number[] = records): number | null {
        const left = (ids: readonly number[]): number[] => ids.map((id) => this.index.get(id)!).filter((i) => this.room[i]! > 0), all = left(records), ids = [...this.index.keys()];
        const found = this.good(left(wanted), all) ?? this.good(all, all) ?? all[0];
        return found === undefined ? null : ids[found]!;
    }

    private good(from: readonly number[], all: readonly number[]): number | null {
        if (from.length === 0) return null;
        const first = [...new Set([from[0]!, from.at(-1)!, ...from])], seen = new Uint8Array(this.room.length), kinds = [...this.kinds.values()].filter(({ left, held }) => left + held.size > 0);
        if (this.used.some((used, i) => used < this.room[i]!)) for (const i of first) if (seen[i] === 0 && this.reach([i], seen).free !== null) return i;
        for (const i of first) if (kinds.every(({ may }) => may[i] === 0 || all.every((other) => may[other] === 1))) return i;
        if (all.length > EXACT) return null;
        const filled = new Set(all.flatMap((other) => this.filledWithout(other).filter((i) => i !== other)));
        return first.find((i) => !filled.has(i)) ?? null;
    }

    /** The records of every set without this one that is filled by pieces which can only be there. */
    private filledWithout(other: number): number[] {
        for (let ids = this.room.flatMap((room, i) => (room > 0 && i !== other ? [i] : [])); ;) {
            const inside = new Set(ids), kinds = [...this.kinds].flatMap(([, { left, held, on }], k) => {
                const count = [...held.values()].reduce((sum, n) => sum + n, left), open = on.filter((i) => this.room[i]! > 0);
                return count > 0 && open.every((i) => inside.has(i)) ? [[k, count, open] as const] : [];
            });
            const within = new RecordChoice(new Map(ids.map((i) => [i, this.room[i]!])), kinds), full = ids.filter((_, k) => within.reach([k], new Uint8Array(ids.length)).free === null);
            if (full.length === ids.length) return ids;
            ids = full;
        }
    }

    /** How many can go from a record before best has to look again. */
    spare(record: number): number {
        const i = this.index.get(record)!;
        return Math.max(1, this.room[i]! - this.used[i]!);
    }

    /** So many pieces of a record go: one, or as many as spare says. */
    take(record: number, n = 1): void {
        const i = this.index.get(record)!;
        if (this.used[i]! + n > this.room[i]!) {
            const { free, from } = this.reach([i], new Uint8Array(this.room.length));
            if (free !== null) this.move(free, from);
            else this.put(this.holds[i]!.values().next().value!, i, -1);
        }
        this.room[i]! -= n;
    }
}
