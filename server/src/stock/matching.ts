// Things that each need one of several places, and places with room for so many of them: a matching. unit-places.ts puts the free
// numbered pieces of an item to the shelf and the records with it. Equal things are one Kind.

/** A place, with room for some. */
export interface Slot<P> { no: number; readonly place: P; room: number; used: number; readonly held: Map<Kind<P>, number> }
/** Things that can be at the same places. */
export interface Kind<P> { no: number; count: number; readonly slots: Slot<P>[] }

export const slot = <P>(place: P, room: number): Slot<P> => ({ no: 0, place, room, used: 0, held: new Map() });

export function put<P>(to: Slot<P>, kind: Kind<P>, n: number): void {
    const now = (to.held.get(kind) ?? 0) + n;
    if (now === 0) to.held.delete(kind);
    else to.held.set(kind, now);
    to.used += n;
}

/** How many of a kind have no place. */
export const missingOf = <P>(kind: Kind<P>): number => kind.count - kind.slots.reduce((sum, { held }) => sum + (held.get(kind) ?? 0), 0);

/** Moves things along, one from each place on the way, until there is room where one of these can go: which of them, and where. */
export function makeRoom<P>(starts: Iterable<Kind<P>>): { readonly kind: Kind<P>; readonly to: Slot<P> } | null {
    const from = new Map<Slot<P>, Kind<P>>(), left = new Map<Kind<P>, Slot<P> | null>([...starts].map((kind) => [kind, null])), queue = [...left.keys()];
    for (const kind of queue) for (const next of kind.slots) {
        if (from.has(next)) continue;
        from.set(next, kind);
        if (next.used >= next.room) {
            for (const other of next.held.keys()) if (!left.has(other)) {
                left.set(other, next);
                queue.push(other);
            }
            continue;
        }
        for (let to = next; ;) {
            const mover = from.get(to)!, was = left.get(mover)!;
            if (was === null) return { kind: mover, to };
            put(to, mover, 1);
            put(was, mover, -1);
            to = was;
        }
    }
    return null;
}

/** Gives the things places, as many as can have one at the same time; how many are left. */
export function fill<P>(kinds: Iterable<Kind<P>>): number {
    let missing = 0;
    for (const kind of [...kinds].sort((a, b) => a.slots.length - b.slots.length)) {
        let left = kind.count;
        for (const to of kind.slots) {
            const n = Math.min(left, to.room - to.used);
            if (n > 0) put(to, kind, n);
            left -= n;
        }
        for (; left > 0; left--) {
            const found = makeRoom([kind]);
            if (found === null) break;
            put(found.to, kind, 1);
        }
        missing += left;
    }
    return missing;
}

/** What has no name of its own and can be at every place: it is where room is left. */
export const REST = { no: 0 };

/**
 * What belongs together: a thing can change to a place when the others can move on until its own place is filled again, so when both
 * are in one circle of moves (the strongly connected parts, after Tarjan). By the no of a kind or slot, 0 when it was not reached.
 * every: the places the rest can be at.
 */
export function circles<P>(kinds: readonly Kind<P>[], slots: readonly Slot<P>[], every: readonly Slot<P>[]): Int32Array {
    const nodes: readonly { readonly no: number }[] = [REST, ...kinds, ...slots];
    const next = (node: object): readonly { readonly no: number }[] => {
        if (node === REST) return every;
        if (!('held' in node)) return (node as Kind<P>).slots;
        const { held, used, room } = node as Slot<P>;
        return used < room ? [...held.keys(), REST] : [...held.keys()];
    };
    const seen = new Int32Array(nodes.length), low = new Int32Array(nodes.length), part = new Int32Array(nodes.length), open: number[] = [];
    let last = 0;
    for (const start of kinds) {
        if (seen[start.no] !== 0) continue;
        const path: { no: number; to: readonly { readonly no: number }[]; i: number }[] = [], enter = (no: number): void => {
            seen[no] = low[no] = ++last;
            open.push(no);
            path.push({ no, to: next(nodes[no]!), i: 0 });
        };
        enter(start.no);
        while (path.length > 0) {
            const step = path.at(-1)!, { no, to } = step;
            if (step.i < to.length) {
                const other = to[step.i++]!.no;
                if (seen[other] === 0) enter(other);
                else if (part[other] === 0) low[no] = Math.min(low[no]!, seen[other]!);
                continue;
            }
            path.pop();
            const above = path.at(-1);
            if (above !== undefined) low[above.no] = Math.min(low[above.no]!, low[no]!);
            if (low[no] !== seen[no]) continue;
            for (const member of open.splice(open.lastIndexOf(no))) part[member] = seen[no]!;
        }
    }
    return part;
}
