// Every .NET write to a stock table runs inside StockTransaction.RunAsync, or is listed with its reason in
// stock-writes-allowed.json (#65, "Data"); every Node write to one is a booking (a function of server/src/stock/ with a
// StockChange) or listed in stock-writes-node-allowed.json (#65 steps 7e and 10a). Run with: node --test tests/shared-db/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, blankTsComments, findNodeStockWrites, findStockWrites } from './stock-writes.mjs';

const root = new URL('../../', import.meta.url).pathname;
const allowed = JSON.parse(readFileSync(new URL('stock-writes-allowed.json', import.meta.url), 'utf8'));
const nodeAllowed = JSON.parse(readFileSync(new URL('stock-writes-node-allowed.json', import.meta.url), 'utf8'));
const matches = (rule, key) => {
    const [file, member, write] = rule.split(' :: ');
    const [f, m, w] = key.split(' :: ');
    return file === f && (member === '*' || member === m) && (write === '*' || write === w);
};

test('every stock write outside a stock transaction is allowed, with a reason', t => {
    const outside = findStockWrites(root).filter(w => !w.inside);
    for (const w of outside) t.diagnostic(`outside: ${w.file}:${w.line} ${w.member} ${w.write}`);
    const unknown = outside.filter(w => !Object.keys(allowed).some(rule => matches(rule, w.key)));
    assert.deepEqual(unknown.map(w => `${w.file}:${w.line} ${w.key}`), [],
        'A new write to a stock table outside StockTransaction.RunAsync. Move it inside RunAsync, or add it to ' +
        'tests/shared-db/stock-writes-allowed.json with the reason why it cannot lose or break a change of another writer.');
    for (const [rule, reason] of Object.entries(allowed)) {
        assert.ok(reason.length > 20, `${rule}: give the reason`);
        assert.ok(outside.some(w => matches(rule, w.key)), `${rule}: no longer found, remove it from the list`);
    }
});

test('the search finds the stock writes it must know', () => {
    const all = findStockWrites(root);
    const inside = all.filter(w => w.inside).map(w => w.key);
    // A few that RunAsync guards today, so a broken search cannot pass by finding nothing
    for (const key of ['InventoryService.cs :: CreateItemAsync :: InventoryRepository.CreateAsync',
        'InventoryService.cs :: SetItemCategoryAsync :: InventoryRepository.UpdateAsync',
        'LocationService.cs :: RenameAsync :: InventoryRepository.BulkUpdateLocationAsync'])
        assert.ok(inside.some(k => k.endsWith(key)), key);
    // 20 after steps 10e and 10i-1c; it falls with every write that moves to Node
    assert.ok(all.length > 15, `${all.length} writes found`);
});

test('every Node write to a stock table is allowed, with a reason, and the list holds no stale entry', t => {
    const found = findNodeStockWrites(root);
    for (const w of found) t.diagnostic(`${w.booked ? 'booked' : 'node'}: ${w.file}:${w.line} ${w.key}`);
    assert.deepEqual(found.filter(w => !w.booked && !(w.key in nodeAllowed)).map(w => `${w.file}:${w.line} ${w.key}`), [],
        'A new write of Node to a stock table. Make it a function of server/src/stock/ that takes a StockChange first, or add '
        + 'the key to tests/shared-db/stock-writes-node-allowed.json with the reason why it cannot break another change.');
    for (const [key, reason] of Object.entries(nodeAllowed)) {
        assert.ok(reason.length > 20, `${key}: give the reason`);
        assert.ok(found.some(w => !w.booked && w.key === key), `${key}: no longer found, remove it from the list`);
    }
    // Writes the scan must find, so a broken scan cannot pass by finding nothing
    for (const key of ['server/src/db/migrations/m0001-tables.ts :: InventoryItems :: UPDATE(Location)',
        'server/src/db/migrations/m0001-tables.ts :: Locations :: INSERT', 'server/src/db/migrations/m0001-tables.ts :: CheckoutRecords :: DELETE',
        'server/src/modules/vendors/store.ts :: MaintenanceVisits :: UPDATE(VendorId)',
        'server/src/modules/lookup/explorer.ts :: InventoryItems :: UPDATE(IsMetadataMatched,SelectedMetadataId)'])
        assert.ok(found.some(w => w.key === key), key);
    for (const key of ['records.ts :: CheckoutRecords :: INSERT', 'records.ts :: InventoryItems :: UPDATE(CheckedOutCount,UpdatedAt)',
        'consume.ts :: StockMovements :: INSERT', 'item-write.ts :: InventoryItems :: INSERT', 'item-delete.ts :: InventoryItems :: DELETE',
        'item-convert.ts :: InventoryItems :: UPDATE(CheckedOutCount,ItemType,LostCount,OutForMaintenanceCount)', 'item-location.ts :: InventoryItems :: UPDATE(Location,UpdatedAt)',
        'scan-requests.ts :: ScanRequests :: INSERT', 'kit-book.ts :: KitConsumableAllocations :: INSERT', 'maintenance.ts :: MaintenanceVisits :: INSERT'])
        assert.ok(found.some(w => w.booked && w.key === `server/src/stock/${key}`), key);
});

test('a write in server/src/stock/ needs no entry when its function takes a StockChange first, and nowhere else', () => {
    const write = "    run(change.db, 'DELETE FROM StockMovements');\n}\n", type = "import type { StockChange } from './change.ts';\n";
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

// A small project in a temporary folder, to show what the search counts as inside and outside.
function project(files) {
    const dir = mkdtempSync(join(tmpdir(), 'stock-writes-'));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(join(dir, 'src', name, '..'), { recursive: true });
        writeFileSync(join(dir, 'src', name), text);
    }
    try { return Object.fromEntries(findStockWrites(dir).map(w => [`${w.member} ${w.write}`, w.inside])); }
    finally { rmSync(dir, { recursive: true, force: true }); }
}

const repository = `
public class ItemRepository : IItemRepository
{
    private readonly AppDbContext _context;
    public async Task UpdateAsync(Item item) { _context.InventoryItems.Update(item); await _context.SaveChangesAsync(); }
    public async Task RenameAsync(int id) { _context.Tags.Update(null); await _context.SaveChangesAsync(); }
}`;

test('the search follows helpers and interfaces, and ignores comments and strings', () => {
    const found = project({
        'Repositories/ItemRepository.cs': repository,
        'Services/ItemService.cs': `
public class ItemService : IItemService
{
    private readonly IItemRepository _items;
    private readonly IStockTransaction _stock;
    public Task Book(Item i) => _stock.RunAsync(async () => { await _items.UpdateAsync(i); await Helper(i); });
    private async Task Helper(Item i) => await _items.UpdateAsync(i);
    public async Task Direct(Item i) { await _items.UpdateAsync(i); }
    private async Task Mixed(Item i) => await _items.UpdateAsync(i);
    public Task A(Item i) => _stock.RunAsync(() => Mixed(i));
    public Task B(Item i) => Mixed(i);
    public async Task ViaOther(Item i) { await _items.UpdateAsync(i); }
    public async Task Tags() { await _items.RenameAsync(1); }
    // _stock.RunAsync(async () => { await _items.UpdateAsync(i); })
    public async Task Text(Item i) { var s = "_stock.RunAsync("; await _items.UpdateAsync(i); }
}`,
        'Services/Other.cs': `
public class Other
{
    private readonly IItemService _service;
    private readonly IStockTransaction _stock;
    public Task Run(Item i) => _stock.RunAsync(() => _service.ViaOther(i));
}`,
        'Api/Endpoints.cs': `
public static class Endpoints
{
    public static void Map(App app)
    {
        app.MapPost("/raw", async (AppDbContext db) => await db.Database.ExecuteSqlRawAsync("UPDATE InventoryItems SET Quantity = 0"));
        app.MapPost("/tags", async (AppDbContext db) => await db.Database.ExecuteSqlRawAsync("UPDATE Tags SET Name = ''"));
    }
}`,
    });
    assert.deepEqual(found, {
        'Book ItemRepository.UpdateAsync': true,
        'Helper ItemRepository.UpdateAsync': true,
        'Direct ItemRepository.UpdateAsync': false,
        'Mixed ItemRepository.UpdateAsync': false,
        'ViaOther ItemRepository.UpdateAsync': true,
        'Text ItemRepository.UpdateAsync': false,
        '/raw ExecuteSqlRawAsync': false,
    });
});

const tagRepository = `
public class TagRepository : ITagRepository
{
    private readonly AppDbContext _context;
    public async Task UpdateAsync(Tag tag) { _context.Tags.Update(tag); await _context.SaveChangesAsync(); }
}`;

test('the search finds a repository from GetRequiredService and GetService', () => {
    const found = project({
        'Repositories/ItemRepository.cs': repository,
        'Services/Hook.cs': `
public class Hook
{
    public async Task Fire(IServiceProvider sp) { var repo = sp.GetRequiredService<IItemRepository>(); await repo.UpdateAsync(null); }
    public async Task Maybe(IServiceScope scope) { var repo = scope.ServiceProvider.GetService<Infrastructure.IItemRepository>(); await repo?.UpdateAsync(null); }
    public async Task Chain(IServiceProvider sp) => await sp.GetRequiredService<IItemRepository>().UpdateAsync(null);
    public Task Booked(IServiceProvider sp) =>
        sp.GetRequiredService<IStockTransaction>().RunAsync(() => sp.GetRequiredService<IItemRepository>().UpdateAsync(null));
}`,
    });
    assert.deepEqual(found, {
        'Fire ItemRepository.UpdateAsync': false,
        'Maybe ItemRepository.UpdateAsync': false,
        'Chain ItemRepository.UpdateAsync': false,
        'Booked ItemRepository.UpdateAsync': true,
    });
});

test('the search finds a repository used as its class', () => {
    const found = project({
        'Repositories/ItemRepository.cs': repository,
        'Services/Direct.cs': `
public class Direct
{
    private readonly ItemRepository _repo;
    private readonly IStockTransaction _stock;
    public async Task Save(Item i) { await _repo.UpdateAsync(i); }
    public Task Booked(Item i) => _stock.RunAsync(() => _repo.UpdateAsync(i));
    public async Task Made(AppDbContext db) { var repo = new ItemRepository(db); await repo.UpdateAsync(null); }
    public async Task Once(AppDbContext db) => await new ItemRepository(db).UpdateAsync(null);
}`,
    });
    assert.deepEqual(found, {
        'Save ItemRepository.UpdateAsync': false,
        'Booked ItemRepository.UpdateAsync': true,
        'Made ItemRepository.UpdateAsync': false,
        'Once ItemRepository.UpdateAsync': false,
    });
});

test('the search finds writes that name only the entity', () => {
    const found = project({
        'Repositories/MoveRepository.cs': `
public class MoveRepository : IMoveRepository
{
    private readonly AppDbContext _context;
    public Task PurgeAsync() => _context.Set<StockMovement>().ExecuteDeleteAsync();
    public async Task AddAsync(Location place) { _context.Add(place); await _context.SaveChangesAsync(); }
}`,
        'Services/Moves.cs': `
public class Moves
{
    private readonly IMoveRepository _moves;
    public async Task Clean() { await _moves.PurgeAsync(); await _moves.AddAsync(null); }
}`,
        'Api/Endpoints.cs': `
public static class Endpoints
{
    public static void Map(App app)
    {
        app.MapPost("/set", async (AppDbContext db) => { await db.Set<StockMovement>().Where(m => m.Id == 1).ExecuteDeleteAsync(); });
        app.MapPost("/new", async (AppDbContext db) => { db.Add(new Location { Name = "A" }); await db.SaveChangesAsync(); });
        app.MapPost("/tag", async (AppDbContext db) => { db.Add(new Tag { Name = "A" }); await db.SaveChangesAsync(); });
        app.MapPost("/all", async (AppDbContext db) => await db.Set<InventoryItem>().ExecuteUpdateAsync(s => s.SetProperty(i => i.Quantity, 0)));
    }
}`,
    });
    assert.deepEqual(found, {
        'Clean MoveRepository.PurgeAsync': false,
        'Clean MoveRepository.AddAsync': false,
        '/set ExecuteDelete': false,
        '/new SaveChanges': false,
        '/all ExecuteUpdate': false,
    });
});

test('the search tells apart one name with other types in other methods, and reports one it cannot tell', () => {
    const found = project({
        'Repositories/ItemRepository.cs': repository,
        'Repositories/TagRepository.cs': tagRepository,
        'Services/Two.cs': `
public class Two
{
    private readonly ITagRepository _repo;
    public async Task First(IItemRepository repo) { await repo.UpdateAsync(null); }
    public async Task Second(ITagRepository repo) { await repo.UpdateAsync(null); }
    public async Task Field() { await _repo.UpdateAsync(null); }
    public async Task Both(bool b)
    {
        if (b) { IItemRepository r = Items(); await r.UpdateAsync(null); }
        else { ITagRepository r = Tags(); await r.UpdateAsync(null); }
    }
}`,
        'Api/Endpoints.cs': `
public static class Endpoints
{
    public static void Map(App app)
    {
        app.MapPost("/a", async (IItemRepository repo) => await repo.UpdateAsync(null));
        app.MapPost("/b", async (ITagRepository repo) => await repo.UpdateAsync(null));
    }
}`,
    });
    assert.deepEqual(found, {
        'First ItemRepository.UpdateAsync': false,
        'Both ItemRepository.UpdateAsync': false,
        'Both ItemRepository.UpdateAsync (the name has 2 types here)': false,
        '/a ItemRepository.UpdateAsync': false,
    });
});

test('blank keeps the length and the lines', () => {
    const src = 'a = "x\\"y"; // c\n b = @"p""q"; c = \'"\'; /* d\n e */ f = """\n raw\n """;';
    const out = blank(src);
    assert.equal(out.length, src.length);
    assert.equal(out.split('\n').length, src.split('\n').length);
    assert.equal(out, 'a = "    ";     \n b = @"    "; c = \' \';     \n      f = "  \n    \n   ";');
});
