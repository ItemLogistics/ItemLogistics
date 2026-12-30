// Every Node write to a stock table is a booking (a function with a StockChange, in server/src/stock/ or in a module of BOOKING_FOLDERS) or listed with its
// reason in stock-writes-node-allowed.json (#65 steps 7e and 10a). Run with: node --test tests/scripts/stock-writes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOOKING_FOLDERS, blankTsComments, findNodeStockWrites } from './stock-writes.mjs';

const root = new URL('../../', import.meta.url).pathname;
const nodeAllowed = JSON.parse(readFileSync(new URL('stock-writes-node-allowed.json', import.meta.url), 'utf8'));

test('every Node write to a stock table is allowed, with a reason, and the list holds no stale entry', t => {
    const found = findNodeStockWrites(root);
    for (const w of found) t.diagnostic(`${w.booked ? 'booked' : 'node'}: ${w.file}:${w.line} ${w.key}`);
    assert.deepEqual(found.filter(w => !w.booked && !(w.key in nodeAllowed)).map(w => `${w.file}:${w.line} ${w.key}`), [],
        'A new write of Node to a stock table. Let its function take a StockChange first, in a file directly in one of '
        + `${Object.keys(BOOKING_FOLDERS).join(', ')} (a booking of one of these modules stays in its module), or add `
        + 'the key to tests/scripts/stock-writes-node-allowed.json with the reason why it cannot break another change.');
    for (const [key, reason] of Object.entries(nodeAllowed)) {
        assert.ok(reason.length > 20, `${key}: give the reason`);
        assert.ok(found.some(w => !w.booked && w.key === key), `${key}: no longer found, remove it from the list`);
    }
    // Writes the scan must find, so a broken scan cannot pass by finding nothing
    for (const key of ['server/src/restore/keep.ts :: NumberTemplates :: UPDATE(NextNumber)',
        'server/src/modules/maintenance/vendors/store.ts :: MaintenanceVisits :: UPDATE(VendorId)',
        'server/src/modules/lookup/explorer.ts :: InventoryItems :: UPDATE(IsMetadataMatched,SelectedMetadataId)'])
        assert.ok(found.some(w => w.key === key), key);
    for (const key of ['stock/record-rows.ts :: CheckoutRecords :: INSERT', 'stock/unit-edit.ts :: ItemUnits :: INSERT', 'stock/new-rows.ts :: InventoryItems :: INSERT', 'stock/unit-write.ts :: ItemUnits :: UPDATE(LeftStock,LocationId,RetiredAt)', 'stock/records.ts :: InventoryItems :: UPDATE(CheckedOutCount,UpdatedAt)',
        'stock/consume.ts :: StockMovements :: INSERT', 'stock/item-location.ts :: InventoryItems :: UPDATE(Location,UpdatedAt)',
        'stock/scan-requests.ts :: ScanRequests :: INSERT', 'modules/kits/kit-book.ts :: KitConsumableAllocations :: INSERT',
        'modules/kits/kit-count.ts :: KitConsumableAllocations :: UPDATE(ReconciledAt,UsedQuantity)',
        'modules/maintenance/maintenance.ts :: MaintenanceVisits :: INSERT', 'modules/numbers/number-templates.ts :: NumberTemplates :: INSERT'])
        assert.ok(found.some(w => w.booked && w.key === `server/src/${key}`), key);
});

test('only these files end a checkout: a new way for a piece to come back has to ask for its seal (#460) as they do', () => {
    // records.ts and kit-book.ts ask by the rules of seal-rules.ts. reopen.ts takes a return back, and what is written off does not come back
    const ends = findNodeStockWrites(root).filter(w => w.table === 'CheckoutRecords' && /\b(?:CheckedInAt|<dynamic>)/.test(w.write)).map(w => w.file);
    assert.deepEqual([...new Set(ends)].sort(), ['server/src/modules/kits/kit-book.ts', 'server/src/stock/records.ts', 'server/src/stock/reopen.ts', 'server/src/stock/write-off.ts']);
});

test('a write in server/src/stock/ or a module with bookings needs no entry when its function takes a StockChange first, and nowhere else', () => {
    const write = "    run(change.db, 'DELETE FROM StockMovements');\n}\n", type = "import type { StockChange } from './change.ts';\n";
    const ofModule = "import type { StockChange } from '../../stock/change.ts';\n";
    const cases = {
        'stock/a.ts': [type + `export function a(change: StockChange, id: number): void {\n${write}`, true],
        'stock/b.ts': [type + `function b(\n    change: StockChange,\n    id: number,\n): void {\n${write}`, true],
        'stock/c.ts': [type + `export function c(db: Db, change: StockChange): void {\n${write}`, false],
        'stock/d.ts': [type + `export function d(change: StockChange | Db): void {\n${write}`, false],
        'stock/e.ts': [type + `function e(change: StockChange): void {\n}\nconst f = (change: Db) => {\n${write}`, false],
        'stock/g.ts': [type + `function g(change: StockChange): void {\n}\n    run(db, 'DELETE FROM StockMovements');\n`, false],
        'stock/h.ts': [`interface StockChange { db: Db }\nfunction h(change: StockChange): void {\n${write}`, false],
        'stock/i.ts': [type + `// function i(change: StockChange)\nfunction i(change: Db): void {\n${write}`, false],
        // One key, booked in one place and not in the other: the one that is not
        'stock/j.ts': [type + `function j(change: StockChange): void {\n${write}function k(change: Db): void {\n${write}`, false],
        'modules/kits/a.ts': [ofModule + `export function a(change: StockChange): void {\n${write}`, true],
        'modules/maintenance/a.ts': [ofModule + `function a(change: StockChange): void {\n${write}`, true],
        'modules/numbers/a.ts': [ofModule + `function a(change: StockChange): void {\n${write}`, true],
        'modules/kits/b.ts': [ofModule + `export function b(db: Db): void {\n${write}`, false],
        'modules/kits/c.ts': [type + `export function c(change: StockChange): void {\n${write}`, false],
        'modules/cost/a.ts': [ofModule + `export function a(change: StockChange): void {\n${write}`, false],
        'other/a.ts': ["import type { StockChange } from '../stock/change.ts';\n" + `function a(change: StockChange): void {\n${write}`, false],
    };
    const dir = mkdtempSync(join(tmpdir(), 'stock-writes-node-'));
    try {
        for (const [name, [text]] of Object.entries(cases)) {
            mkdirSync(join(dir, 'server', 'src', name, '..'), { recursive: true });
            writeFileSync(join(dir, 'server', 'src', name), text);
        }
        const found = findNodeStockWrites(dir);
        assert.deepEqual(Object.fromEntries(found.map(w => [w.file.slice('server/src/'.length), w.booked])),
            Object.fromEntries(Object.entries(cases).map(([name, [, ok]]) => [name, ok])));
        assert.equal(found.find(w => w.file.endsWith('j.ts')).line, 6);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the Node scan reads SQL in strings, not in comments, in any letter case and quoting, with tables from code, and keys an UPDATE by its columns', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stock-writes-node-'));
    mkdirSync(join(dir, 'server', 'src'), { recursive: true });
    writeFileSync(join(dir, 'server', 'src', 'a.ts'), [
        "// UPDATE InventoryItems SET Quantity = 0", "/* DELETE FROM StockMovements */ const re = /[/'`]x/;",
        "run(db, 'UPDATE \"InventoryItems\" SET \"Quantity\" = ?, Name = trim(Name, \\'x\\') WHERE Id = ?');",
        "const t = `INSERT OR REPLACE INTO Locations (Name) VALUES (${'x'})`; // https://example.test",
        "run(db, `DELETE FROM ${table} WHERE Id = 1`); run(db, 'UPDATE Tags SET Name = 1'); run(db, 'UPDATE ClientsX SET A = 1');",
        // Any letter case, every quoting SQLite takes, a schema before the table
        "run(db, 'update \"inventoryitems\" set \"Quantity\" = ? where \"Id\" = ?'); run(db, 'Delete From [StockMovements]');",
        "run(db, 'insert into main.`CheckoutRecords` (Id) values (1)'); run(db, 'UPDATE OR IGNORE \"main\".[KitCheckouts] SET [Status] = 1 WHERE 1');",
        "run(db, 'update inventoryitemsx set a = 1'); run(db, 'delete from main.Tags'); log(`update ${version} found`);",
        "log(`update ${c} (process ${p})`); log('Last update: ' + when); log(`update to ${v} failed; ${'x'}`);",
    ].join('\n'));
    // One file per write from code, so each gives its own key: in lower case, with nothing after the table, with an
    // alias, the table joined on with +, and a comment in the SQL
    const dynamic = {
        b: 'run(db, `delete from ${t}`);', c: 'run(db, `delete from ${t};`);', d: 'run(db, `update ${t} as x set a = 1`);',
        e: 'run(db, `replace into ${t}\n values (1)`);', f: "run(db, 'UPDATE ' + t + ' SET \"Quantity\" = 0');",
        g: "run(db, 'DELETE FROM \"' + 'StockMovements' + '\"');", h: "run(db, 'update ' + t + ' set a = 1');",
        i: "run(db, 'UPDATE /* x */ \"InventoryItems\" SET \"Quantity\" = 0');", j: "run(db, `insert or replace into ${t} values (1)`);",
    };
    for (const [name, text] of Object.entries(dynamic)) writeFileSync(join(dir, 'server', 'src', `${name}.ts`), text);
    try {
        assert.deepEqual(findNodeStockWrites(dir).map(w => `${w.line} ${w.key}`), [
            '5 server/src/a.ts :: <dynamic> :: DELETE', '7 server/src/a.ts :: CheckoutRecords :: INSERT',
            '3 server/src/a.ts :: InventoryItems :: UPDATE(Name,Quantity)', '6 server/src/a.ts :: InventoryItems :: UPDATE(Quantity)',
            '7 server/src/a.ts :: KitCheckouts :: UPDATE(Status)', '4 server/src/a.ts :: Locations :: INSERT', '6 server/src/a.ts :: StockMovements :: DELETE',
            '1 server/src/b.ts :: <dynamic> :: DELETE', '1 server/src/c.ts :: <dynamic> :: DELETE', '1 server/src/d.ts :: <dynamic> :: UPDATE',
            '1 server/src/e.ts :: <dynamic> :: REPLACE', '1 server/src/f.ts :: <dynamic> :: UPDATE', '1 server/src/g.ts :: <dynamic> :: DELETE',
            '1 server/src/h.ts :: <dynamic> :: UPDATE', '1 server/src/i.ts :: InventoryItems :: UPDATE(Quantity)', '1 server/src/j.ts :: <dynamic> :: INSERT',
        ]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const src = "a = '//x'; // c\n b = `${ {}.x }/*`; /* d */ c = x / 2 / 3; d = /\\//;";
    assert.equal(blankTsComments(src), "a = '//x';     \n b = `${ {}.x }/*`;         c = x / 2 / 3; d = /\\//;");
});

// A Node project in a temporary folder with these files under server/src: the keys the scan reports, with their lines
function nodeScan(files) {
    const dir = mkdtempSync(join(tmpdir(), 'stock-writes-node-'));
    mkdirSync(join(dir, 'server', 'src'), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'server', 'src', name), text);
    try { return findNodeStockWrites(dir).map(w => `${w.line} ${w.key}`); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the Node scan finds insertMany by the table it is given, and every way to hide that table', () => {
    const own = 'export function insertMany(db: Db, table: string): void {\n    run(db, `INSERT INTO ${table} VALUES (1)`);\n}\n';
    assert.deepEqual(nodeScan({
        'a.ts': "import { insertMany, run } from './db/db.ts';\ninsertMany(change.db, 'InventoryItems', ['Id'], rows);\ninsertMany(db, 'Tags', ['Name'], rows);",
        'b.ts': "insertMany(open(file, { a: [1, 2] }), \"StockMovements\", COLUMNS, rows); // insertMany(db, 'Clients', [], [])",
        'c.ts': "insertMany(db, table, COLUMNS, rows);", 'd.ts': "insertMany(db, `${'Item'}Units`, COLUMNS, rows);", 'e.ts': "insertMany(db, 'Tags' + '', COLUMNS, rows);",
        'f.ts': "import { insertMany as add } from './db/db.ts';", 'g.ts': 'const add = insertMany;', 'h.ts': 'work(db, insertMany);',
        // Its own statement counts only in its own file
        'i.ts': own,
    }), ['2 server/src/a.ts :: InventoryItems :: INSERT', '1 server/src/b.ts :: StockMovements :: INSERT', ...['c', 'd', 'e', 'f', 'g', 'h'].map(f => `1 server/src/${f}.ts :: <dynamic> :: INSERT`),
        '2 server/src/i.ts :: <dynamic> :: INSERT']);
});

test('the Node scan keys an UPDATE by every column of its SET clause (SQL strings, names, comments and subqueries do not end it), and reads escaped quotes', () => {
    const visits = 'UPDATE "MaintenanceVisits" SET';
    const found = nodeScan({
        // A SQL string in the first column, in a template, a "..." and a '...' literal (\' is the SQL quote there)
        'a.ts': `run(db, \`${visits} "Status" = 'Open', "VendorId" = NULL, "Quantity" = 1 WHERE "Id" = ?\`);`,
        'b.ts': `run(db, "UPDATE \\"MaintenanceVisits\\" SET \\"Status\\" = 'Open', VendorId = NULL, Quantity = 1");`,
        'c.ts': `run(db, '${visits} "Status" = \\'Open\\', "VendorId" = NULL, "Quantity" = 1 WHERE 1');`,
        // '' inside a SQL string, with a comma and WHERE in it; a CASE; a subquery with its own WHERE
        'd.ts': `run(db, \`${visits} "Notes" = 'it''s, WHERE x', "Quantity" = 1\`);`,
        'e.ts': `run(db, \`${visits} "VendorId" = CASE WHEN "Status" = 'Open' THEN NULL ELSE "VendorId" END, "Quantity" = 0 WHERE "VendorId" = ?\`);`,
        'f.ts': `run(db, \`${visits} "VendorId" = (SELECT "Id" FROM "Vendors" WHERE "Name" = 'a'), [Quantity] = 2\`);`,
        // A SQL comment between the columns; \n in a '...' literal; a ${ } part with quotes in it
        'g.ts': `run(db, \`${visits} "VendorId" = NULL, -- unlink, 'x'\n "Quantity" = 1;\`);`,
        'h.ts': `run(db, '${visits} "VendorId" = NULL,\\n"Quantity" = 1');`,
        'i.ts': `run(db, \`${visits} "VendorId" = \${on ? 'NULL' : "1"}, "Quantity" = 1\`);`,
        // Not known to its end: + joins more on, a SQL string or a ${ } that is not closed
        'j.ts': `run(db, '${visits} "VendorId" = NULL' + more);`,
        'k.ts': `run(db, \`${visits} "VendorId" = 'x, "Quantity" = 1\`);`,
        'l.ts': `run(db, \`${visits} "VendorId" = \${a\`);`,
        // The clause ends at WHERE or ; and a later column of another statement is not counted
        'm.ts': `run(db, \`${visits} "VendorId" = NULL WHERE "Quantity" = 1; SELECT 1, "Quantity" = 2\`);`,
        // The table's quotes escaped in a template; a bare table before an escaped line break
        'n.ts': 'run(db, `DELETE FROM \\`StockMovements\\``); run(db, \'UPDATE InventoryItems\\nSET Quantity = 0\');',
        // A -- comment ended by a written \n (or \r\n) before the table, and between the SET columns
        'o.ts': `run(db, 'DELETE FROM -- all of them\\nStockMovements WHERE 1'); run(db, "UPDATE -- fix\\r\\nInventoryItems SET Quantity = 0");`,
        'p.ts': `run(db, '${visits} "VendorId" = NULL -- unlink\\n, "Quantity" = 1 WHERE "Id" = ?');`,
        'q.ts': `run(db, "UPDATE \\"MaintenanceVisits\\" SET \\"VendorId\\" = NULL -- unlink\\r\\n, \\"Quantity\\" = 1");`,
        // \r alone and a written backslash before n do not end a -- comment: the rest of the literal is comment, as SQLite reads it
        'r.ts': `run(db, '${visits} "VendorId" = NULL -- unlink\\r, "Quantity" = 1'); run(db, '${visits} "Status" = 1 -- a\\\\n, "Quantity" = 1');`,
        's.ts': `run(db, 'DELETE FROM -- x\\rStockMovements');\nrun(db, 'DELETE FROM -- x\\\\nInventoryItems');\n`,
    });
    assert.deepEqual(found, [
        '1 server/src/a.ts :: MaintenanceVisits :: UPDATE(Quantity,Status,VendorId)',
        '1 server/src/b.ts :: MaintenanceVisits :: UPDATE(Quantity,Status,VendorId)',
        '1 server/src/c.ts :: MaintenanceVisits :: UPDATE(Quantity,Status,VendorId)',
        '1 server/src/d.ts :: MaintenanceVisits :: UPDATE(Notes,Quantity)',
        '1 server/src/e.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/f.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/g.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/h.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/i.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/j.ts :: MaintenanceVisits :: UPDATE(<dynamic>,VendorId)',
        '1 server/src/k.ts :: MaintenanceVisits :: UPDATE(<dynamic>,VendorId)',
        '1 server/src/l.ts :: MaintenanceVisits :: UPDATE(<dynamic>)',
        '1 server/src/m.ts :: MaintenanceVisits :: UPDATE(VendorId)',
        '1 server/src/n.ts :: InventoryItems :: UPDATE(Quantity)', '1 server/src/n.ts :: StockMovements :: DELETE',
        '1 server/src/o.ts :: InventoryItems :: UPDATE(Quantity)', '1 server/src/o.ts :: StockMovements :: DELETE',
        '1 server/src/p.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/q.ts :: MaintenanceVisits :: UPDATE(Quantity,VendorId)',
        '1 server/src/r.ts :: MaintenanceVisits :: UPDATE(Status)', '1 server/src/r.ts :: MaintenanceVisits :: UPDATE(VendorId)',
    ]);
});

test('the Node scan reads TypeScript and JavaScript in each module flavour, not declarations or other files', () => {
    const write = "run(db, 'DELETE FROM StockMovements');";
    const files = Object.fromEntries(['a.ts', 'b.mts', 'c.cts', 'd.js', 'e.mjs', 'f.cjs', 'g.d.ts', 'h.json', 'i.tsx.txt'].map(name => [name, write]));
    assert.deepEqual(nodeScan(files), ['a.ts', 'b.mts', 'c.cts', 'd.js', 'e.mjs', 'f.cjs']
        .map(name => `1 server/src/${name} :: StockMovements :: DELETE`));
});
