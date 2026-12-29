// What is told about the parts of machines (#11): a real list through bookList, its message read from the database and given to the
// senders (notify/render.ts, notify/mail-lines.ts), and the webhook events, whose sums by holder are always the pieces that are out.
import assert from 'node:assert/strict';
import { noticeLines } from '../src/notify/mail-lines.ts';
import { noticePush, type NoticeSwitches } from '../src/notify/render.ts';
import { checkIn } from '../src/stock/records.ts';
import { list, row } from './scan-helpers.ts';
import { installs, L, T, type Fixture } from './machine-helpers.ts';
import { english, rows, sql } from './stock-helpers.ts';

const ALL: NoticeSwitches = { checkout: true, checkin: true, lost: true, lowstock: true, login: true, software: true };
interface Told { readonly pushes: unknown[]; readonly mail: string[]; readonly events: unknown[] }
/** What the senders make of the queued messages, and the events; then they are gone. */
function told(s: Fixture): Told {
    const queued = rows(s.file, 'SELECT Id, Kind, Name, Payload, CreatedAt FROM Notifications ORDER BY Id').map((r) => ({
        Id: Number(r['Id']), Kind: String(r['Kind']), Name: String(r['Name']), Payload: String(r['Payload']), CreatedAt: Number(r['CreatedAt']) }));
    s.fresh();
    const notices = queued.filter((r) => r.Kind === 'notice');
    return {
        pushes: notices.map((r) => noticePush(r.Name, JSON.parse(r.Payload), ALL)).map((push) => [push!.title, push!.body]),
        mail: notices.flatMap((r) => noticeLines(r, english)).map((line) => `${line.event}: ${line.text}`),
        events: queued.filter((r) => r.Kind === 'event').map((r) => {
            const { item, ...data } = JSON.parse(r.Payload) as { item: { name: string; quantity: number } };
            return [r.Name, item.name, item.quantity, data];
        }),
    };
}
const about = (machine: string, quantity: number, more = {}): unknown => ({ actor: 'alex', checkedOutBy: machine, quantity, installedIn: machine, ...more });

installs('one list, one message: installed, then two of them taken out, and what a receiver gets', async (s) => {
    const { laptop, ram } = s, disk = s.machine('Disk', 'D1');
    await s.into(laptop.ref, [row(ram, 4), s.piece(disk)]);
    assert.deepEqual(told(s), {
        pushes: [['5 Parts Installed', `alex installed 4x RAM in ${L}\nalex installed 1x Disk (S/N D1) in ${L}`]],
        mail: [`checkout: alex installed 4x RAM in ${L}`, `checkout: alex installed 1x Disk (S/N D1) in ${L}`],
        events: [['item.checkout', 'RAM', 8, about(L, 4)], ['item.checkout', 'Disk', 1, about(L, 1, { serialNumber: 'D1' })]],
    });
    await s.move(list([row(ram, 2)]));
    assert.deepEqual(told(s), { pushes: [['Item Taken Out', `alex took RAM out of ${L}`]], mail: [`checkin: alex took 2x RAM out of ${L}`], events: [['item.checkin', 'RAM', 8, about(L, 2)]] });
    // Two records of one machine are one row, and so one event
    await s.into(laptop.ref, [row(ram, 1)]);
    told(s);
    await s.move(list([row(ram, 3), s.piece(disk)], { locationId: s.shelf('Shelf B') }));
    assert.deepEqual(told(s), {
        pushes: [['4 Parts Taken Out', `alex took 3x RAM out of ${L}\nalex took 1x Disk (S/N D1) out of ${L}`]],
        mail: [`checkin: alex took 3x RAM out of ${L}`, `checkin: alex took 1x Disk (S/N D1) out of ${L}`],
        events: [['item.checkin', 'RAM', 8, about(L, 3)], ['item.checkin', 'Disk', 1, about(L, 1, { serialNumber: 'D1' })]],
    });
});

installs('a machine that has another name by now: people read that one, a receiver gets the holder it was told', async (s) => {
    const { laptop, ram } = s, now = 'Notebook (S/N L1)';
    await s.into(laptop.ref, [row(ram, 2)]);
    sql(s.file, "UPDATE InventoryItems SET Name = 'Notebook' WHERE Id = ?", laptop.item);
    told(s);
    await s.book((c) => checkIn(c, Number(s.recordsOf(ram)[0]!['Id']), null));
    assert.deepEqual(told(s), { pushes: [['Item Taken Out', `alex took RAM out of ${now}`]], mail: [`checkin: alex took 2x RAM out of ${now}`], events: [['item.checkin', 'RAM', 8, about(L, 2)]] });
    // One row that takes out what went in under both names
    await s.into(laptop.ref, [row(ram, 1)]);
    sql(s.file, "UPDATE InventoryItems SET Name = 'Laptop' WHERE Id = ?", laptop.item);
    await s.into(laptop.ref, [row(ram, 2)]);
    await s.into(laptop.ref, [row(ram, 1)]);
    assert.deepEqual(told(s).events, [[now, 1], [L, 2], [L, 1]].map(([name, n]) => ['item.checkout', 'RAM', 8, about(String(name), Number(n))]));
    await s.move(list([row(ram, 4)]));
    assert.deepEqual(told(s), {
        pushes: [['Item Taken Out', `alex took RAM out of ${L}`]], mail: [`checkin: alex took 4x RAM out of ${L}`],
        events: [['item.checkin', 'RAM', 8, about(now, 1)], ['item.checkin', 'RAM', 8, about(L, 3)]],
    });
    // Lost and found are about the same holder too
    await s.into(laptop.ref, [row(ram, 1)]);
    sql(s.file, "UPDATE ItemUnits SET SerialNumber = 'L2' WHERE Id = ?", laptop.unit);
    const part = Number(s.recordsOf(ram).at(-1)!['Id']);
    told(s);
    await s.lose(part);
    assert.deepEqual(told(s), {
        pushes: [['Item Marked Lost', 'RAM (last installed in Laptop (S/N L2)) marked as lost']], mail: ['lost: 1x RAM marked as lost, last installed in Laptop (S/N L2)'],
        events: [['item.lost', 'RAM', 8, about(L, 1)]],
    });
    await s.found(part);
    assert.deepEqual(told(s).events, [['item.found', 'RAM', 8, about(L, 1)]]);
});

installs('from a person, from another machine, and out into check', async (s) => {
    const { laptop, other, ram } = s, disk = s.machine('Disk', 'D1');
    await s.out(ram);
    await s.into(laptop.ref, [s.piece(disk)]);
    told(s);
    await s.into(other.ref, [row(ram, 1, { recordId: Number(s.recordsOf(ram)[0]!['Id']) }), s.piece(disk)]);
    const sam = { actor: 'alex', checkedOutBy: 'Sam', quantity: 1 }, d1 = { serialNumber: 'D1' };
    assert.deepEqual(told(s), {
        // The loan of Sam ends with it, so it is not only about parts
        pushes: [['4 Items Checked Out or Returned', `Sam returned 1x RAM\nalex installed 1x RAM in ${T}\nalex took 1x Disk (S/N D1) out of ${L}\nalex installed 1x Disk (S/N D1) in ${T}`]],
        mail: ['checkin: Sam returned 1x RAM', `checkout: alex installed 1x RAM in ${T}`, `checkin: alex took 1x Disk (S/N D1) out of ${L}`, `checkout: alex installed 1x Disk (S/N D1) in ${T}`],
        events: [['item.checkin', 'RAM', 8, sam], ['item.checkout', 'RAM', 8, about(T, 1)], ['item.checkin', 'Disk', 1, about(L, 1, d1)], ['item.checkout', 'Disk', 1, about(T, 1, d1)]],
    });
    await s.into(laptop.ref, [s.piece(disk)]);
    assert.deepEqual(told(s).pushes, [['2 Parts Installed or Taken Out', `alex took 1x Disk (S/N D1) out of ${T}\nalex installed 1x Disk (S/N D1) in ${L}`]]);
    await s.move(list([s.piece(disk)], { locationId: s.returns }));
    assert.deepEqual(told(s), {
        pushes: [['Item Taken Out', `alex took Disk (S/N D1) out of ${L} (in check: Returns)`]], mail: [`checkin: alex took 1x Disk (S/N D1) out of ${L} (in check: Returns)`],
        events: [['item.checkin', 'Disk', 1, about(L, 1, { ...d1, inCheck: 'Returns' })]],
    });
    // What was in check was reported before, so only the way in is new; a loan and a kit are told as ever
    await s.into(laptop.ref, [s.piece(disk)]);
    assert.deepEqual(told(s).events, [['item.checkout', 'Disk', 1, about(L, 1, d1)]]);
    await s.out(ram);
    assert.deepEqual(told(s), { pushes: [['Item Checked Out', 'Sam checked out RAM']], mail: ['checkout: Sam checked out 1x RAM'], events: [['item.checkout', 'RAM', 8, sam]] });
});

installs('lost in a client\'s machine, found, lost and written off', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { ram } = s, pc = s.clientMachine(4, 'Office PC', 'PC-1'), PC = 'Office PC (S/N PC-1)';
    await s.into(pc, [row(ram, 2)]);
    const part = Number(s.recordsOf(ram)[0]!['Id']);
    told(s);
    await s.lose(part);
    const lost = { pushes: [['Item Marked Lost', `RAM (last installed in ${PC}) marked as lost`]], mail: [`lost: 2x RAM marked as lost, last installed in ${PC}`], events: [['item.lost', 'RAM', 8, about(PC, 2)]] };
    assert.deepEqual(told(s), lost);
    await s.found(part);
    assert.deepEqual(told(s), { pushes: [], mail: [], events: [['item.found', 'RAM', 8, about(PC, 2)]] });
    await s.lose(part);
    assert.deepEqual(told(s), lost);
    await s.writeOff(part);
    assert.deepEqual(told(s).events, [['item.writtenoff', 'RAM', 6, about(PC, 2)]]);
    // Of a loan nothing is new
    await s.lose(await s.out(ram));
    assert.deepEqual(told(s).events.at(-1), ['item.lost', 'RAM', 6, { actor: 'alex', checkedOutBy: 'Sam', quantity: 1 }]);
});
