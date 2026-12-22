using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests;

// Runs on a real database, because waiting and rolling back cannot be shown with lists in memory.
public class StockTransactionTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();

    public ValueTask InitializeAsync() => _db.InitializeAsync();
    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private Task<int> CheckOut(int item, int quantity = 1) => _db.Use<IServiceProvider, int>(s => s.CheckOut(item, quantity));
    private Task CheckIn(int record) => _db.Use<IServiceProvider>(s => s.CheckIn(record));
    private Task Consume(int item, int quantity = 1) => _db.Use<IServiceProvider>(s => s.Consume(item, quantity));

    // Starts all of them at once and counts those that were not refused.
    private static async Task<int> InParallel(IEnumerable<Func<Task>> actions)
    {
        var results = await Task.WhenAll(actions.Select(action => Task.Run(async () =>
        {
            try { await action(); return true; }
            catch (InvalidOperationException) { return false; }
        })));
        return results.Count(ok => ok);
    }

    [Fact]
    public async Task ParallelCheckoutsAndReturns_KeepCountersAndRecordsEqual()
    {
        // Fewer drills than requests.
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 30 });

        Assert.Equal(30, await InParallel(Enumerable.Range(0, 50).Select<int, Func<Task>>(_ => () => CheckOut(drill))));
        Assert.Empty(await _db.DifferencesAsync());
        Assert.Equal(30, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);

        // Everything is returned twice at the same time, and the second return has to be refused.
        var records = await _db.Read(db => db.CheckoutRecords.Select(r => r.Id).ToListAsync());
        var returns = records.Select<int, Func<Task>>(id => () => CheckIn(id)).ToList();

        Assert.Equal(30, await InParallel(returns.Concat(returns)));
        Assert.Equal(0, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task EditingAnItem_DoesNotUndoStockChangesMadeAtTheSameTime()
    {
        var category = await _db.Use<ICategoryService, CategoryDto>(s => s.CreateAsync(new CreateCategoryDto("Tools", null)));
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 100 });
        var screws = await _db.AddAsync(new ConsumableItem { Name = "Screws", Quantity = 100 });

        await InParallel(Enumerable.Range(0, 15).SelectMany(i => new Func<Task>[]
        {
            () => CheckOut(drill),
            () => _db.Use<IInventoryService>(s => s.SetItemLocationAsync(drill, $"Shelf {i}", 1, "alex")),
            () => _db.Use<IInventoryService>(s => s.SetItemCategoryAsync(drill, i % 2 == 0 ? category.Id : null, 1, "alex")),
            () => Consume(screws, 2),
            () => _db.Use<IInventoryService>(s => s.SetItemPublicAsync(screws, i % 2 == 0))
        }));

        Assert.Equal(15, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(70, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task AFailureInTheMiddle_LeavesNothingBehindAndSendsNothing()
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });
        var screws = await _db.AddAsync(new ConsumableItem { Name = "Screws", Quantity = 20 });
        var open = await CheckOut(drill);
        _db.Messages.Queued.Clear();
        _db.Failure.On = true;

        Func<Task>[] actions = [() => CheckOut(drill), () => CheckIn(open), () => Consume(screws)];
        foreach (var action in actions) await Assert.ThrowsAsync<IOException>(action);

        Assert.Equal(1, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(20, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Equal(0, await _db.Read(db => db.StockMovements.CountAsync()));
        Assert.Empty(await _db.DifferencesAsync());
        Assert.Empty(_db.Messages.Queued);
    }

    [Fact]
    public async Task ARefusedChange_IsNotStoredByTheNextOneInTheSameRequest()
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await _db.Use<IServiceProvider>(async s =>
        {
            _db.Failure.On = true;
            await Assert.ThrowsAsync<IOException>(() => s.CheckOut(drill, 2));
            _db.Failure.On = false;
            await s.CheckOut(drill, 1, "Kim");
        });

        Assert.Equal(1, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal("Kim", Assert.Single(await _db.Read(db => db.CheckoutRecords.ToListAsync())).CheckedOutBy);
    }

    [Fact]
    public async Task MessagesAreQueuedWithTheChange_AndAFailedMessageFailsIt()
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await CheckOut(drill, 2);
        Assert.Equal(["item.booked", "item.checkout"], _db.Messages.Queued);

        _db.Messages.Fails = true;
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => CheckOut(drill));
        Assert.Equal(2, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AChangeInsideAnother_IsOnlySavedTogetherWithIt(bool secondFails)
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await _db.Use<IServiceProvider>(async services =>
        {
            var both = services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
            {
                await services.CheckOut(drill);
                Assert.Empty(_db.Messages.Queued);
                // Handling the error here must not save the first half.
                try { await services.CheckOut(drill, secondFails ? 9 : 1); }
                catch (InvalidOperationException) { }
            });
            if (secondFails) await Assert.ThrowsAsync<InvalidOperationException>(() => both);
            else await both;
        });

        Assert.Equal(secondFails ? 0 : 2, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(secondFails ? 0 : 4, _db.Messages.Queued.Count);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task TheStartCheck_NamesCountersThatDoNotMatchTheRecords()
    {
        var id = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5, CheckedOutCount = 2 });
        await _db.AddAsync(new ReusableItem { Name = "Saw", Quantity = 5 });

        Assert.Equal($"Item {id} 'Drill': counter says 2 checked out, records say 0.", Assert.Single(await _db.DifferencesAsync()));
    }

    [Fact]
    public async Task TheStartCheck_AlsoWorksAfterAConsumableWasConverted()
    {
        var bolts = await _db.AddAsync(new ConsumableItem { Name = "Bolts", Quantity = 5 });
        await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5, LostCount = 1 });

        await _db.Use<IInventoryService>(s => s.ConvertItemTypeAsync(bolts, 1, "alex"));

        Assert.Contains("1 lost, records say 0", Assert.Single(await _db.DifferencesAsync()));
    }

    [Fact]
    public async Task DeletingAKit_KeepsTheRecordsOfItsMembers()
    {
        // Two drills went out with the kit and are lost, as Node books it (server/src/stock/kit-book.ts)
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5, LostCount = 2 });
        var kit = await _db.AddAsync(new KitItem { Name = "Install kit", Components = [new KitComponent { ComponentItemId = drill, Quantity = 1 }] });
        await _db.Use<AppDbContext>(async db =>
        {
            db.KitCheckouts.Add(new KitCheckout { Id = 1, KitItemId = kit, CheckedOutBy = "Sam", Quantity = 2, IsLost = true, CheckedInAt = DateTime.UtcNow });
            db.CheckoutRecords.Add(new CheckoutRecord { InventoryItemId = drill, CheckedOutBy = "Sam", Quantity = 2, IsLost = true, CheckedInAt = DateTime.UtcNow, KitCheckoutId = 1 });
            await db.SaveChangesAsync();
        });
        await _db.Use<IInventoryService>(s => s.DeleteItemAsync(kit, 1, "alex"));

        Assert.Equal(0, await _db.Read(db => db.KitCheckouts.CountAsync()));
        Assert.Empty(await _db.DifferencesAsync());
        // The record stays without its kit, so Node can still book the piece as found (server/test/stock-records.test.ts)
        var record = await _db.Read(db => db.CheckoutRecords.SingleAsync());
        Assert.Equal((drill, 2, true, null), (record.InventoryItemId, record.Quantity, record.IsLost, record.KitCheckoutId));
        Assert.Equal(3, (await _db.ItemAsync<ReusableItem>(drill)).AvailableQuantity);
    }

    [Fact]
    public async Task ConvertingBack_TakesTheMaintenanceCountFromTheOpenVisits()
    {
        // What an older version left behind: converted while two were away, and returned afterwards.
        var pump = await _db.AddAsync(new ReusableItem { Name = "Pump", Quantity = 5, OutForMaintenanceCount = 2 });
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlAsync($"""
            UPDATE InventoryItems SET ItemType = 0 WHERE Id = {pump};
            INSERT INTO MaintenanceVisits (InventoryItemId, Quantity, OutForMaintenanceAt, ReturnedAt) VALUES ({pump}, 2, '2026-01-01 00:00:00', '2026-01-02 00:00:00')
            """));

        await _db.Use<IInventoryService>(s => s.ConvertItemTypeAsync(pump, 1, "alex"));

        Assert.Equal(5, (await _db.ItemAsync<ReusableItem>(pump)).AvailableQuantity);
    }
}
