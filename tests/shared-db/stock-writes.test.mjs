// Every .NET write to a stock table runs inside StockTransaction.RunAsync, or is listed with its reason in
// stock-writes-allowed.json (#65, "Data"). The writes of Node: tests/scripts/stock-writes.test.mjs.
// Run with: node --test tests/shared-db/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, findStockWrites } from './stock-writes.mjs';

const root = new URL('../../', import.meta.url).pathname;
const allowed = JSON.parse(readFileSync(new URL('stock-writes-allowed.json', import.meta.url), 'utf8'));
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
    for (const key of ['InventoryService.cs :: SetItemLocationAsync :: InventoryRepository.UpdateAsync',
        'InventoryService.cs :: SetItemCategoryAsync :: InventoryRepository.UpdateAsync',
        'LocationService.cs :: RenameAsync :: InventoryRepository.BulkUpdateLocationAsync'])
        assert.ok(inside.some(k => k.endsWith(key)), key);
    // 14 after step 11; nothing calls them any more, they go with the .NET app
    assert.ok(all.length > 12, `${all.length} writes found`);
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
