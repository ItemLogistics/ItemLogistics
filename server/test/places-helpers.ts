// Random items with pieces that have a serial number and loans, parts, checks, kits and losses without one, and every way each can be put
// together (#11), for stock-places-random and stock-places-press: the rules of src/stock/unit-places.ts once more, slow and simple.
import type { MachineRef } from '../src/stock/machines.ts';
import type { Machines } from './machine-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

export type Kind = 'Sam' | 'Ben' | 'kit' | 'check' | 'machine' | 'client';
export interface Loan { readonly kind: Kind; readonly quantity: number; readonly day: number; readonly lost: boolean }
export interface Piece { readonly day: number; readonly back: number | null; readonly own: boolean }
export interface Item { readonly quantity: number; readonly maintenance: number; readonly loans: readonly Loan[]; readonly pieces: readonly Piece[] }
/** Where each piece is: the index of a loan, or null for the shelf and maintenance. */
export type Way = readonly (number | null)[];

/** Always the same numbers for a seed, so that a failure comes again (Mulberry32: every bit changes, so also a pick of a few is random). */
export function random(seed: number): (below: number) => number {
    let state = seed * 104729 + 77;
    return (below) => {
        state = (state + 0x6d2b79f5) >>> 0;
        let x = Math.imul(state ^ (state >>> 15), state | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) % below;
    };
}

/** Every way an item can be put together: the slow and simple program. */
export function everyWay({ quantity, loans, pieces }: Item): Way[] {
    const found: Way[] = [], way: (number | null)[] = [], left = loans.map((l) => l.quantity);
    let there = quantity - left.reduce((a, b) => a + b, 0);
    const can = (p: Piece, l: Loan): boolean => (p.back === null || p.back < l.day) && ((l.kind === 'kit' && l.day > p.day) || (l.day < p.day && !p.own));
    const next = (k: number): void => {
        if (k === pieces.length) return void found.push([...way]);
        if (there > 0) {
            there--;
            way[k] = null;
            next(k + 1);
            there++;
        }
        loans.forEach((l, j) => {
            if (left[j]! < 1 || !can(pieces[k]!, l)) return;
            left[j]!--;
            way[k] = j;
            next(k + 1);
            left[j]!++;
        });
    };
    next(0);
    return found;
}

export function randomItem(pick: (below: number) => number): Item {
    const one = <X>(of: readonly X[]): X => of[pick(of.length)]!;
    const pieces = Array.from({ length: 1 + pick(5) }, (): Piece => {
        const day = one([4, 4, 7, 9]);
        return { day, back: pick(3) === 0 ? day + one([1, 4]) : null, own: pick(8) === 0 };
    });
    const quantity = pieces.length + pick(3), loans: Loan[] = [];
    for (let k = pick(5), left = quantity; k > 0 && left > 0; k--) {
        const kind = one<Kind>(['Sam', 'Ben', 'kit', 'check', 'machine', 'client']), size = Math.min(left, pick(4) === 0 ? 2 : 1);
        loans.push({ kind, quantity: size, day: kind === 'kit' ? one([2, 6, 10, 12]) : one([2, 3, 3, 6, 10]), lost: pick(7) === 0 });
        left -= size;
    }
    const left = quantity - loans.reduce((sum, l) => sum + l.quantity, 0);
    return { quantity, maintenance: left > 0 && pick(6) === 0 ? 1 : 0, loans, pieces };
}

/** Writes such an item into the file; the Ids of it, its loans and its pieces. A loan began in the minute of its index. */
export function builder(s: Machines, laptop: MachineRef, pc: MachineRef, own: number) {
    const at = (day: number, minute = 0): string => `2026-12-${String(day).padStart(2, '0')} 08:${String(minute).padStart(2, '0')}:00`;

    return (name: string, { quantity, maintenance, loans, pieces }: Item) => {
        const item = s.drill(name, quantity), ids = loans.map(({ kind, quantity: size, day }, k) => {
            const id = kind === 'client' ? s.install(item, pc, { quantity: size }) : s.install(item, laptop, { quantity: size, text: kind });
            if (kind !== 'client' && kind !== 'machine') sql(s.file, 'UPDATE CheckoutRecords SET InstalledInUnitId = NULL WHERE Id = ?', id);
            if (kind === 'check') sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?)', id, s.returns);
            if (kind === 'kit') {
                sql(s.file, `INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation) VALUES (?, 'kit', 1, ?, 0, 0)`, item, at(day, k));
                sql(s.file, 'UPDATE CheckoutRecords SET KitCheckoutId = (SELECT max(Id) FROM KitCheckouts) WHERE Id = ?', id);
            }
            sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', at(day, k), id);
            return id;
        });
        for (const [k, loan] of loans.entries()) if (loan.lost) {
            sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = ? WHERE Id = ?', at(13), ids[k]!);
            sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount - ?, LostCount = LostCount + ? WHERE Id = ?', loan.quantity, loan.quantity, item);
        }
        sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = ? WHERE Id = ?', maintenance, item);
        const units = pieces.map((p, k) => {
            const id = s.add(item, `${name}-${k}`, { CreatedAt: at(p.day, 30), ...(p.own ? { LocationId: own } : {}) });
            if (p.back !== null) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
                VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, item, at(p.day, 31), at(p.back, 32), id);
            return id;
        });
        return { item, ids, units };
    };
}
