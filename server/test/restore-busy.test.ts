// A restore on a busy site (src/restore, #65 step 11): another program writes a row every few milliseconds the whole time, while
// the app books and reads. The restore ends, no reader sees an error or half a state, and every booking that was answered is in
// the restored data or in the .bak. Several rounds, as the .NET app's test of a restore while others keep working.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { asSqlite, scalar } from '../src/db/sqlite.ts';
import { consume } from '../src/stock/consume.ts';
import { fileOf } from './any-db.ts';
import { until } from './notify-helpers.ts';
import { patient, rows } from './step7-helpers.ts';
import { intact, PLENTY, site, value } from './restore-helpers.ts';

const FILL = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000) INSERT INTO ActivityLogs (Action, Username, Details, Timestamp) SELECT 'Old', 'alex', printf('%.400c', 'x'), '2026-01-01 00:00:00' FROM n;";
/** Another program: a row every 3 ms, waiting for a lock as long as it takes; it says how many when its stdin ends. */
const WRITER = `
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[1], { timeout: 60000 });
const add = db.prepare("INSERT INTO ActivityLogs (Action, Username, Timestamp) VALUES ('Other', 'other', '2026-01-01 00:00:00')");
let n = 0;
process.stdin.on('end', () => { console.log(n); process.exit(0); }).resume();
setInterval(() => { add.run(); n++; }, 3);
`;

test('a row every few milliseconds, readers and bookings: the restore ends, and no answered booking is lost', async (t) => {
    const s = site(t);
    const upload = s.backup(`${FILL} UPDATE InventoryItems SET Name = 'From the backup'`);
    const program = spawn(process.execPath, ['--input-type=module', '-e', WRITER, fileOf(s.live)], { stdio: ['pipe', 'pipe', 'inherit'] });
    const wrote = once(program.stdout, 'data');
    const others = (): number => Number(value(fileOf(s.live), "SELECT COUNT(*) FROM ActivityLogs WHERE Action = 'Other'"));
    await until(() => others() > 0);

    let working = true, reads = 0;
    const answered: string[] = [];
    const seen = new Set<string>();
    const book = async (who: string): Promise<void> => {
        for (let n = 0; working; n++) {
            const note = `${who}-${n}`;
            await s.book((c) => void consume(c, { itemId: s.screws, quantity: 1, notes: note, jobNumber: null, clientId: null, usedBy: null }), { access: patient(s.access) });
            answered.push(note);
            await sleep(1);
        }
    };
    const read = async (): Promise<void> => {
        for (; working; reads++) {
            // The stock and its movements always fit: one state, never a part of the old and a part of the new one
            seen.add(s.access.read((db) => {
                asSqlite(db).exec('BEGIN');
                const [name, left, used] = [scalar(db, 'SELECT Name FROM InventoryItems'), scalar(db, 'SELECT Quantity FROM InventoryItems'), scalar(db, 'SELECT COUNT(*) FROM StockMovements')];
                assert.equal(Number(left) + Number(used), PLENTY);
                asSqlite(db).exec('COMMIT');
                return String(name);
            }));
            await sleep(2);
        }
    };
    const work = [book('a'), book('b'), read()];
    const kept = new Set<string>();
    // The work goes on between the restores, however slow the computer is
    const goesOn = async (): Promise<void> => {
        const [bookings, readings, written] = [answered.length + 8, reads + 20, others() + 20];
        await until(() => answered.length >= bookings && reads >= readings && others() >= written, 120_000);
    };
    for (let round = 0; round < 3; round++) {
        assert.equal(await s.restore(s.again(upload)), null, JSON.stringify(s.lines.filter((l) => l.level !== 'info')));
        for (const { Notes } of rows(s.bak, 'SELECT Notes FROM StockMovements')) kept.add(String(Notes));
        for (const file of [s.live, s.bak]) intact(fileOf(file));
        await goesOn();
    }
    working = false;
    await Promise.all(work);
    program.stdin.end();
    const [count] = (await wrote) as [Buffer];
    await once(program, 'close');

    for (const { Notes } of rows(s.live, 'SELECT Notes FROM StockMovements')) kept.add(String(Notes));
    assert.deepEqual(answered.filter((note) => !kept.has(note)), [], 'every answered booking is in the data or in a .bak');
    assert.ok(answered.length > 20 && reads > 50 && Number(String(count)) > 50, `${answered.length} bookings, ${reads} reads, ${String(count)} rows`);
    assert.deepEqual([...seen].sort(), ['From the backup', 'Screws']);
    assert.equal(s.quantity() + Number(value(fileOf(s.live), 'SELECT COUNT(*) FROM StockMovements')), PLENTY);
});
