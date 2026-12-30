// How long it takes to know where the pieces of a long list are (#11, src/stock/unit-places.ts), for an item with far more pieces, loans
// and records in check than a site has, to enter a number that was away, and to know the seals of many pieces (#460). It measures time, so it runs alone (npm run test:timing).
//
// With SQLite the processor time counts, with PostgreSQL the clock, as its work is done in another process. Then a busy computer gets as much
// more time as it needs for PLAIN, before each round; the best of the rounds counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, efDate, int, run, withImmediate, type Db } from '../src/db/db.ts';
import { itemById } from '../src/stock/item-row.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { beforeList } from '../src/stock/move-unit.ts';
import { sealsOfItem } from '../src/stock/seal-read.ts';
import { answerRows } from '../src/stock/seal-return.ts';
import { FreePlaces } from '../src/stock/unit-places.ts';
import { addSerial } from '../src/stock/unit-edit.ts';
import { openDb, POSTGRES, workTime } from './any-db.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { seals, type Seals } from './seal-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

/** The time so many minutes after the first loan could begin. */
const after = (minutes: number): string => efDate(new Date(Date.UTC(2026, 10, 1) + minutes * 60_000));
/** Numbered pieces and loans without a number. Every loan began between two numbers, so no two pieces are equal. */
function seed(s: Pick<Machines, 'file'>, item: number, name: string, pieces: number, loans: number, every: number): void {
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

/** An item whose pieces are all sealed and lent, each with ten parts that were in it and one that is; the Ids of the pieces. */
function sealedPieces(s: Seals, pieces: number): { item: number; units: number[] } {
    const item = s.drill('Big case', pieces), part = s.drill('Cell', pieces), pieceOf = 'FROM ItemUnits WHERE InventoryItemId = ?';
    seed(s, item, 'BC', pieces, 0, 1);
    sql(s.file, `INSERT INTO Seals (UnitId, Number, NumberKey, SealedAt, SealedBy, LookedAt, LookedBy) SELECT Id, SerialNumber || '-S', SerialNumber || '-S', '2026-12-01 00:00:00', 'alex', '2026-12-01 00:00:00', 'alex' ${pieceOf}`, item);
    for (let i = 0; i <= 10; i++) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, InstalledInUnitId)
        SELECT ?, 'Big case', 1, '2026-10-01 00:00:00', ${i === 0 ? 'NULL' : "'2026-10-02 00:00:00'"}, 0, Id ${pieceOf}`, part, item);
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId) SELECT InventoryItemId, 'Sam', 1, '2026-12-02 00:00:00', 0, Id ${pieceOf}`, item);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = ? WHERE Id IN (?, ?)', pieces, item, part);
    return { item, units: rows(s.file, `SELECT Id ${pieceOf} ORDER BY Id`, item).map((r) => Number(r['Id'])) };
}

// On PostgreSQL there are no statistics here, as after a move of the data: a statement that joins every record with every piece takes seconds then
test('the seals of an item with two thousand sealed pieces: their states are known at once', (t) => {
    const s = seals(t), { item, units } = sealedPieces(s, 2000), rounds = new Rounds();
    s.read((db) => {
        for (let round = 0; round < 5; round++) {
            const states = rounds.of(db, () => sealsOfItem(db, item));
            assert.deepEqual([states.size, [...states.values()].filter(({ state }) => state === 'intact').length], [units.length, units.length]);
        }
    });
    const took = rounds.best(t);
    assert.ok(took < (POSTGRES ? 200 : 300), `${took} ms`);
});

test('a list of 200 rows with an answer for each seal: where each row goes is known at once', async (t) => {
    const s = seals(t), { item, units } = sealedPieces(s, 1000), rounds = new Rounds(), target = { shelf: null, check: false, person: null, clientId: null, serviceId: null, into: null };
    const sealOfUnit = new Map(rows(s.file, 'SELECT Id, UnitId FROM Seals').map((r) => [Number(r['UnitId']), Number(r['Id'])]));
    const scanned = units.slice(400, 600).map((unitId) => row(item, 1, { unitId, sealId: sealOfUnit.get(unitId)!, sealIntact: true })), answers = list(scanned);
    for (let round = 0; round < 5; round++) await s.book((c) => {
        const items = new Map([[item, beforeList(c, item, scanned, machinesNow(c.db, [item]), false)]]);
        assert.deepEqual(new Set(rounds.of(c.db, () => answerRows(c, scanned, answers, target, null, items))), new Set(['list']));
    });
    const took = rounds.best(t);
    assert.ok(took < (POSTGRES ? 800 : 300), `${took} ms`);
});
