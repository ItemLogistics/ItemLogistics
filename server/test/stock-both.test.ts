// Two servers, each a process of its own, book the same item 2,000 times through bookStock (src/stock/change.ts, #50): no booking is lost or
// made twice, the counters are those of the records, nobody gets a piece that is not there, and the history has one unbroken chain.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkHistory } from '../src/audit/check.ts';
import { checkOut } from '../src/stock/records.ts';
import { folderOf } from './any-db.ts';
import { beginHistory, endsFirst } from './db-helpers.ts';
import { setting } from './step7-helpers.ts';
import { refusal, rows, stock } from './stock-helpers.ts';

const CHILD = fileURLToPath(new URL('stock-both-child.ts', import.meta.url)), ROUNDS = 200, FEW = 5;
interface Told { readonly records: number[]; readonly got: number[]; readonly refused: number }

test('two processes book one item 2,000 times: no booking is lost, and the last pieces go to one each', async (t) => {
    const s = stock(t), drill = s.reusable('Drill', 2 * ROUNDS), few = s.reusable('Lamp', FEW);
    setting(s.file, 'module.audit.enabled', 'true');
    beginHistory(s.file);
    const start = async (name: string) => {
        const child = spawn(process.execPath, [CHILD, JSON.stringify(s.file), folderOf(s.file), name, ...[drill, few, ROUNDS].map(String)], { stdio: ['pipe', 'pipe', 'inherit'] });
        const end = once(child, 'close');
        endsFirst(t, { kill: () => child.kill('SIGKILL'), exited: end } as unknown as Parameters<typeof endsFirst>[1]);
        let said = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => { said += text; });
        await Promise.race([once(child.stdout, 'data'), end]);
        return { go: () => child.stdin.write('go\n'), told: async (): Promise<Told> => (assert.deepEqual(await end, [0, null], said), JSON.parse(said.split('\n')[1]!) as Told) };
    };
    const both = await Promise.all(['one', 'two'].map(start));
    for (const { go } of both) go();
    const [one, two] = await Promise.all(both.map(({ told }) => told())) as [Told, Told];

    const made = [...one.records, ...two.records], got = [...one.got, ...two.got];
    assert.deepEqual([made.length, new Set([...made, ...got]).size, got.length, one.refused + two.refused], [6 * ROUNDS, 6 * ROUNDS + FEW, FEW, 20 - FEW]);
    const stored = rows(s.file, 'SELECT Id, CheckedOutBy, Quantity, CheckedInAt FROM CheckoutRecords WHERE InventoryItemId = ? ORDER BY Id', drill);
    assert.deepEqual(stored.map((r) => r['Id']), made.toSorted((a, b) => a - b), 'every record that was answered, and no other');
    assert.deepEqual([one, two].map(({ records }, i) => stored.filter((r) => r['CheckedOutBy'] === ['one', 'two'][i]).map((r) => r['Id']).join() === records.join()), [true, true]);
    assert.deepEqual([stored.filter((r) => r['CheckedInAt'] === null).length, s.counters(drill), s.counters(few)],
        [2 * ROUNDS, { quantity: 2 * ROUNDS, checkedOut: 2 * ROUNDS, lost: 0 }, { quantity: FEW, checkedOut: FEW, lost: 0 }]);
    assert.deepEqual(s.differences(), []);
    // The log and the history have a line for each booking, in the same order
    const bookings = 10 * ROUNDS + FEW;
    assert.equal(s.logs().length, bookings);
    assert.deepEqual(rows(s.file, "SELECT Action, EntityId FROM AuditEntries WHERE EntityType = 'InventoryItem' ORDER BY Id"), rows(s.file, 'SELECT Action, EntityId FROM ActivityLogs ORDER BY Id'));
    const { entries, fault } = await s.access.readPaged((db) => checkHistory(db, null));
    assert.deepEqual([entries, fault], [bookings + 1, null]);
    assert.match(await refusal(s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'three', quantity: 1, notes: null }))), /^Only 0 available/);
});
