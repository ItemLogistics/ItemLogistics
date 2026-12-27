// How long it takes to know where the pieces of a long list are (#11, src/stock/unit-places.ts), for an item with far more pieces, loans
// and records in check than a site has, and to enter a number that was away. It measures time, so it runs alone (npm run test:timing).
//
// With SQLite the processor time counts, with PostgreSQL the clock, as its work is done in another process. Then a busy computer gets as much
// more time as it needs for PLAIN, before each round; the best of the rounds counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, efDate, int, run, withImmediate, type Db } from '../src/db/db.ts';
import { itemById } from '../src/stock/item-row.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { beforeList } from '../src/stock/move-unit.ts';
import { FreePlaces } from '../src/stock/unit-places.ts';
import { addSerial } from '../src/stock/unit-edit.ts';
import { openDb, POSTGRES, workTime } from './any-db.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

/** The time so many minutes after the first loan could begin. */
const after = (minutes: number): string => efDate(new Date(Date.UTC(2026, 10, 1) + minutes * 60_000));
/** Numbered pieces and loans without a number. Every loan began between two numbers, so no two pieces are equal. */
function seed(s: Machines, item: number, name: string, pieces: number, loans: number, every: number): void {
    const db = openDb(s.file);
    try {
        withImmediate(db, () => {
            for (let i = 0; i < pieces; i++) run(db, 'INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (?, ?, ?, ?)', int(item), `${name}${i}`, `${name}${i}`, after(5 * i + 3));
            for (let i = 0; i < loans; i++) run(db, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, ?, 1, ?, 0)', int(item), `P${i}`, after(every * i));
            run(db, 'UPDATE InventoryItems SET CheckedOutCount = ? WHERE Id = ?', int(loans), int(item));
        });
    } finally {
        db.close();
    }
}

/** Every piece, read a few times: what the database, the way to it and reading its rows take. */
const PLAIN = 'SELECT * FROM ItemUnits', PLAIN_ROUNDS = 5;
/** What that takes PostgreSQL on a fast computer that does nothing else. */
const PLAIN_MS = 10;
/** The rounds of one test, and the best of them. */
class Rounds {
    private work = Infinity;
    private plain = POSTGRES ? Infinity : 0;
    /** One round; what work gives. */
    of<T>(db: Db, work: () => T): T {
        if (POSTGRES) {
            const before = workTime();
            for (let i = 0; i < PLAIN_ROUNDS; i++) assert.ok(all(db, PLAIN).length >= 1000);
            this.plain = Math.min(this.plain, workTime() - before);
        }
        const began = workTime(), result = work();
        this.work = Math.min(this.work, workTime() - began);
        return result;
    }
    /** The best of all rounds in ms, on PostgreSQL as on a fast computer. */
    best(t: { diagnostic(text: string): void }): number {
        const best = this.work / Math.max(1, this.plain / PLAIN_MS);
        t.diagnostic(`${best.toFixed(1)} ms${POSTGRES ? ` (measured ${this.work.toFixed(1)}, the plain look ${this.plain.toFixed(1)})` : ''}`);
        return best;
    }
}

/** Rounds of a list about a fifth of the pieces of an item. */
function measure(s: Machines, name: string, pieces: number, inCheck: boolean): Rounds {
    const loans = pieces * 0.3, item = s.drill(name, pieces * 1.3);
    seed(s, item, name, pieces, loans, inCheck ? 7 : 16);
    if (inCheck) sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT Id, ? FROM CheckoutRecords WHERE InventoryItemId = ?', s.returns, item);
    const oldest = Number(rows(s.file, 'SELECT min(Id) AS Id FROM CheckoutRecords WHERE InventoryItemId = ?', item)[0]!['Id']);
    // In check all of them say so, and each gets a record of the one group
    const listed = rows(s.file, 'SELECT Id FROM ItemUnits WHERE InventoryItemId = ? ORDER BY Id LIMIT ? OFFSET ?', item, pieces / 5, pieces * 0.4)
        .map((r) => ({ unitId: Number(r['Id']), recordId: inCheck ? oldest : null, quantity: 1 }));
    return s.read((db) => {
        assert.equal(new FreePlaces(db, itemById(db, item)!).of(listed[0]!.unitId).there, true);
        const rounds = new Rounds();
        for (let round = 0; round < 30; round++) {
            const { free } = rounds.of(db, () => beforeList({ db } as unknown as Parameters<typeof beforeList>[0], item, listed, machinesNow(db, [item]), true)!);
            assert.deepEqual([free.size, [...free.values()].filter(({ record }) => record !== null).length], [listed.length, inCheck ? listed.length : 0]);
        }
        return rounds;
    });
}

/** Rounds of entering a number again, with hundreds of loans without one. isBack: it came back since they began, so it is on none of them. */
async function enter(s: Machines, name: string, pieces: number, isBack: boolean): Promise<Rounds> {
    const loans = pieces * 0.3, item = s.drill(name, pieces * 1.3), rounds = new Rounds();
    seed(s, item, name, pieces, loans, 16);
    const unit = Number(rows(s.file, 'SELECT max(Id) AS Id FROM ItemUnits WHERE InventoryItemId = ?', item)[0]!['Id']);
    if (isBack) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
        VALUES (?, 'Kim', 1, '2026-12-10 00:00:00', '2026-12-11 00:00:00', 0, ?)`, item, unit);
    for (let round = 0; round < 10; round++) {
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = CreatedAt WHERE Id = ?', unit);
        await s.book((c) => {
            const { outWithout } = rounds.of(c.db, () => addSerial(c, { itemId: item, serialNumber: `${name}${pieces - 1}` }));
            assert.equal(outWithout.length, isBack ? 0 : loans);
        });
    }
    return rounds;
}

// Six times what it takes on a fast machine, as a busy CI runner needs three times as long. A look at the whole item for each row takes seconds.
// PostgreSQL has less to spare, as a busy computer is taken out of its times already: three times what a fast one takes
for (const [inCheck, most] of [[false, POSTGRES ? 100 : 150], [true, POSTGRES ? 350 : 600]] as const) test(`a thousand pieces and a list of 200 rows${inCheck ? ', all from one check place' : ''}: where they are is known at once`, (t) => {
    const took = measure(machines(t), 'Fan', 1000, inCheck).best(t);
    assert.ok(took < most, `${took} ms`);
});

for (const [isBack, most] of [[true, POSTGRES ? 150 : 120], [false, POSTGRES ? 250 : 120]] as const) test(`a number entered again on an item with a thousand pieces and 300 loans${isBack ? ', whose piece is on none of them' : ''}`, async (t) => {
    const took = (await enter(machines(t), 'Fan', 1000, isBack)).best(t);
    assert.ok(took < most, `${took} ms`);
});
