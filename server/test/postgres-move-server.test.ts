// A server before and after `database move` (src/db/postgres/move.ts, #50): it says the same with PostgreSQL as with its file, and none that starts
// while the move runs, or is slow to start, works with data that is moved away under it.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HEAD_NOTE, readNote } from '../src/db/audit-head-file.ts';
import { placeText } from '../src/db/place.ts';
import { MODULES } from '../src/modules/registry.ts';
import { MAIN, tempFolder } from './db-helpers.ts';
import { ALEX_TOKEN } from './db-next-cases.ts';
import { exitWithin } from './helpers.ts';
import { command, dataFolder, noteOf, onFile } from './postgres-move-cases.ts';
import { onPostgres, placeOf, testDatabase } from './postgres-helpers.ts';
import { valuesOf } from './postgres-migrate-cases.ts';
import { errors, onDatabase, said, type Server } from './postgres-start-helpers.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

const NOTHING = "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace";
/** Amounts that the move cuts to whole numbers. Not a useful life: with a fraction there the valuation cannot be shown at all before the move. */
const ODD = `UPDATE InventoryItems SET Quantity = 5.5, MinimumQuantity = ' 2 pieces' WHERE Id = 3; UPDATE InventoryItems SET LostCount = 1.9, OutForMaintenanceCount = 0.2 WHERE Id = 5;
    UPDATE CheckoutRecords SET Quantity = 1.9 WHERE Id = 4; UPDATE KitCheckouts SET Quantity = 1.4; UPDATE KitComponents SET Quantity = 2.6 WHERE Id = 2; UPDATE KitConsumableAllocations SET AllocatedQuantity = 2.5, UsedQuantity = 0.5;
    UPDATE MaintenanceSchedules SET IntervalValue = 12.7; UPDATE MaintenanceVisits SET Quantity = 1.2; UPDATE NumberTemplates SET NextNumber = 12.5, Digits = '4 digits'; UPDATE StockMovements SET Quantity = 12.5 WHERE Id = 1;`;
/** One entry, without which there is no report of the software. */
const SOFTWARE = "INSERT INTO SoftwareEntries (Name, Seats, CreatedAt, UpdatedAt) VALUES ('Office', 5, '2026-01-01 00:00:00', '2026-01-01 00:00:00');";

const PAGES = ['/', '/Inventory', '/Terminal', ...['stock', 'checkout', 'lost', 'inventory', 'software', 'kits', 'reconcile', 'expiry', 'barcodes', 'activity', 'audit', 'valuation', 'forecast', 'maintenance', 'jobs'].map((tab) => `/Reports?tab=${tab}`),
    ...['ExportAuditCsv', 'ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv'].map((handler) => `/Reports?handler=${handler}`),
    ...['cost/valuation', 'forecast', 'inventory/available', 'inventory/form-data', 'inventory/kit/reconcile/pending', 'vendors', 'webhooks', 'apikeys', 'number-templates'].map((path) => `/api/${path}`)];
/**
 * The server with a clock that stands at NOW when it starts and goes on from there. Many pages say how long ago something was, so the servers before and
 * after the move must not start in another hour or on another day, and what they say must not depend on the day of the test.
 */
const NOW = Date.parse('2026-12-27T10:10:00Z');
function atNow(t: TestContext): string {
    const file = join(tempFolder(t), 'main.mjs');
    writeFileSync(file, `const Real = Date, ahead = ${NOW} - Real.now();
        globalThis.Date = class Date extends Real {
            constructor(...at) { if (at.length === 0) super(Real.now() + ahead); else super(...at); }
            static now() { return Real.now() + ahead; }
            static [Symbol.hasInstance](value) { return value instanceof Real; }
        };
        await import(${JSON.stringify(new URL('../src/main.ts', import.meta.url).href)});`);
    return file;
}
/** What every page says to alex, who signed in long ago, line by line, without what is another one a minute later: the tokens, the time of now, and the minutes since something was. */
async function pagesOf({ url }: Server): Promise<Map<string, string[]>> {
    const pages = new Map<string, string[]>(), isNow = (at: string): boolean => Math.abs(Date.parse(at) - NOW) < 3_600_000;
    for (const path of PAGES) {
        const res = await fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: `inv_session=${ALEX_TOKEN}` } }), text = `${res.status} ${await res.text()}`;
        pages.set(path, text.replaceAll(/nonce="[^"]*"/g, 'nonce').replaceAll(/((?:af-token|hidden)" value=")[\w-]{80,}"/g, '$1').replaceAll(/<time datetime="([^"]*)"[^>]*>[^<]*/g, (time, at: string) => (isNow(at) ? '<time>' : time))
            .replaceAll(/("runOutDate":"[\d-]+)[^"]*/g, '$1').replaceAll(path.endsWith('JobsCsv') ? /,\d{5},/g : /^$/g, ',minutes,').split(/\n|(?<=\}),(?=\{)/));
    }
    return pages;
}
/** What of before is not the same after. The list of the history went on, with the files that were written and the start: nothing of it may be gone. */
const gone = (before: Map<string, string[]>, after: Map<string, string[]>): string[] => [...before].flatMap(([path, lines]) => {
    const now = after.get(path)!, all = new Set(now);
    if (path.endsWith('tab=audit')) return [];
    return (path.endsWith('AuditCsv') ? lines.filter((line) => !all.has(line) && !line.includes(',Last entry of the history,')) : lines.length !== now.length ? [`${lines.length} lines -> ${now.length}`] : lines.flatMap((line, i) => (line === now[i] ? [] : [`${line} -> ${now[i]}`]))).slice(0, 3).map((line) => `${path} ${line}`);
});

test('a server that ran with its file: with the address it waits for the move, then every page and file is the same, and the old file starts no more', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const { data, file } = dataFolder(t, MODULES.map(({ key }) => `INSERT INTO AppSettings ("Key", Value, UpdatedAt) VALUES ('module.${key}.enabled', 'true', '2026-01-01 00:00:00') ON CONFLICT ("Key") DO UPDATE SET Value = 'true';`).join('') + ODD + SOFTWARE);
    const entry = atNow(t), address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data }, refused = async (to: string, why: RegExp): Promise<void> => {
        const server = await onDatabase(t, to, { data });
        assert.equal((await exitWithin(server)).code, 1, server.stdout());
        assert.match(errors(server).join(), why);
    };
    const stopped = async (server: Server): Promise<void> => { server.child.kill('SIGTERM'); assert.equal((await exitWithin(server)).code, 0, server.stdout()); };
    const old = await onDatabase(t, '', { data, entry });
    await old.ready;
    const busy = await command(['database', 'move', '--from', file], env);
    assert.deepEqual([busy.code, valuesOf(address, NOTHING)], [1, []]);
    assert.match(busy.out, /a server or another program has the file open: stop it first/);
    const before = await pagesOf(old);
    assert.deepEqual([...before].filter(([, lines]) => !lines[0]!.startsWith('200 ')).map(([path, lines]) => `${path} ${lines[0]}`), []);
    await stopped(old);
    await refused(address, new RegExp(`^the server does not start: the data is still in ${file}: move it with sudo itemlogistics-server database move --from ${file}, or take the address out`));
    const check = await command(['audit', 'check', '--db', file]), moved = await command(['database', 'move', '--from', file], env);
    assert.equal(moved.code, 0, moved.out);
    assert.equal((await command(['audit', 'check'], env)).out, check.out);
    assert.match(check.out, /"fault": null/);
    assert.equal(readNote(placeOf(address), data)?.place, placeText(placeOf(address)), HEAD_NOTE);

    await refused('', new RegExp(`^the server does not start: the data was moved to PostgreSQL t_\\w+ on .*: the address is missing in /etc/itemlogistics/database\\.env; to work with this old file again, run sudo itemlogistics-server database use --db ${file}$`));
    const now = await onDatabase(t, address, { data, entry });
    await now.ready;
    const after = await pagesOf(now);
    // Only what calculates with the amounts of ODD as they are says something else, and the log names each of them
    assert.deepEqual(gone(before, after), [
        '/api/forecast 200 [{"id":1,"name":"Schrauben 4 × 40","quantity":93,"avgDailyUse":0.4166666666666667,"daysRemaining":223.2,"runOutDate":"2027-08-07"}] -> '
            + '200 [{"id":1,"name":"Schrauben 4 × 40","quantity":93,"avgDailyUse":0.4,"daysRemaining":232.5,"runOutDate":"2027-08-16"}]',
        '/api/number-templates 200 [{"id":1,"next":"T-12.5"}] -> 200 [{"id":1,"next":"T-0012"}]',
    ]);
    assert.equal(moved.out.match(/"event":"converted"/g)?.length, 14, moved.out);
    await stopped(now);
    assert.ok(!now.stdout().includes('"audit-note"'), 'the note of the history went along');
    assert.deepEqual(valuesOf(address, `SELECT "Action" FROM "AuditEntries" WHERE "Action" = 'HistoryGap'`), []);

    // The file back in use: PostgreSQL is refused then, as both go their own way
    assert.equal((await command(['database', 'use', '--db', file])).code, 0);
    await refused(address, /^the server does not start: PostgreSQL t_\w+ on .* has the data of .*inventory\.db from .*, and .*inventory\.db was used after that: to go on with the file, /);
    const back = await onDatabase(t, '', { data });
    await back.ready;
    await stopped(back);
});

/** `start` whose first program, `migrate`, comes after a move has done this to the file: the start has already looked at the file then. */
async function overtaken(t: TestContext, change: string): Promise<{ server: Server; file: string }> {
    const { data, file } = dataFolder(t), entry = join(tempFolder(t), 'entry.mjs');
    writeFileSync(entry, `const { DatabaseSync } = await import('node:sqlite'), { endMove, markMove } = await import(${JSON.stringify(new URL('../src/db/moved.ts', import.meta.url).href)});
        const db = new DatabaseSync(process.argv[4]), move = { id: 'one', place: 'PostgreSQL stock on db.example:5432', at: '2026-12-27T10:00:00Z' };
        ${change};
        db.close();
        await import(${JSON.stringify(new URL(`file://${MAIN}`).href)});`);
    return { file, server: await onDatabase(t, '', { data, entry: fileURLToPath(new URL('./front-start-child.ts', import.meta.url)), env: { FRONT_ENTRY: entry, ITEMLOGISTICS_NODE_TEXTS: REPOSITORY_TEXTS } }) };
}
const marksOf = (file: string): unknown[] => onFile(file, (db) => db.prepare("SELECT Key FROM NodeState WHERE Key LIKE 'database.%'").all().map((row) => row['Key']));

test('a server that looked at its file before the move and opens it after it does not start', async (t) => {
    const { server, file } = await overtaken(t, 'endMove(db, move)');
    assert.equal((await exitWithin(server)).code, 1, server.stdout());
    assert.match(errors(server).join(), /^the server does not start: the data was moved to PostgreSQL stock on db\.example:5432 on /);
    assert.deepEqual([said(server, 'up-to-date').length, said(server, 'ready').length, marksOf(file)], [1, 0, ['database.moved-to']]);
});

test('the same when that move was stopped halfway: the server goes on with the file, and the mark goes, as PostgreSQL would lack what is booked now', async (t) => {
    const { server, file } = await overtaken(t, "markMove(db, 'moving', move)");
    await server.ready;
    assert.equal(said(server, 'move-settled').length, 1);
    assert.deepEqual(marksOf(file), []);
});
