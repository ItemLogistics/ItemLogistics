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

    private Task<CheckoutRecordDto> CheckOut(int item, int quantity = 1) => _db.Use<ICheckoutService, CheckoutRecordDto>(
        s => s.CheckOutAsync(new CheckOutItemDto(item, "Sam", quantity, null), 1, "alex"));
    private Task CheckIn(int record) => _db.Use<ICheckoutService>(s => s.CheckInAsync(new CheckInItemDto(record, null), 1, "alex"));
    private Task Consume(int item, int quantity = 1) => _db.Use<ICheckoutService>(s => s.ConsumeAsync(new ConsumeItemDto(item, quantity, null), 1, "alex"));
    private Task Restock(int item, int quantity = 1) => _db.Use<ICheckoutService>(s => s.RestockAsync(new RestockItemDto(item, quantity, null), 1, "alex"));
    private Task<KitActionResultDto> CheckOutKit(int kit, int quantity = 1) => _db.Use<IKitService, KitActionResultDto>(
        s => s.CheckOutKitAsync(new KitActionDto(kit, quantity, "Sam"), 1, "alex"));
    private Task SendToMaintenance(int item, int quantity) => _db.Use<IMaintenanceService>(
        s => s.MarkOutAsync(new MarkOutForMaintenanceDto(item, quantity, null, null), 1, "alex"));

    private async Task<(int Drill, int Screws, int Kit)> AddKitAsync(int drills, int screws)
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = drills });
        var box = await _db.AddAsync(new ConsumableItem { Name = "Screws", Quantity = screws });
        var kit = new KitItem { Name = "Install kit" };
        kit.Components.Add(new KitComponent { ComponentItemId = drill, Quantity = 1 });
        kit.Components.Add(new KitComponent { ComponentItemId = box, Quantity = 2 });
        return (drill, box, await _db.AddAsync(kit));
    }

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
        // Screws for 10 of the 25 kits, and fewer drills than requests.
        var (drill, screws, kit) = await AddKitAsync(drills: 30, screws: 20);
        var kits = 0;

        var singles = await InParallel(Enumerable.Range(0, 50).Select<int, Func<Task>>(i => i % 2 == 0
            ? () => CheckOut(drill)
            : async () =>
            {
                if ((await CheckOutKit(kit)).Completed) Interlocked.Increment(ref kits);
                else throw new InvalidOperationException("short");
            })) - kits;

        Assert.Empty(await _db.DifferencesAsync());
        Assert.Equal(singles + kits, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.InRange(singles + kits, 25, 30);
        Assert.Equal(20 - 2 * kits, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Equal(kits, await _db.Read(db => db.KitCheckouts.CountAsync()));

        // Everything is returned twice at the same time, and the second return has to be refused.
        var records = await _db.Read(db => db.CheckoutRecords.Where(r => r.KitCheckoutId == null).Select(r => r.Id).ToListAsync());
        var kitCheckouts = await _db.Read(db => db.KitCheckouts.Select(k => k.Id).ToListAsync());
        var returns = records.Select<int, Func<Task>>(id => () => CheckIn(id)).Concat(
            kitCheckouts.Select<int, Func<Task>>(id => () => _db.Use<IKitService>(s => s.CheckInKitAsync(id, null, false, 1, "alex")))).ToList();

        Assert.Equal(singles + kits, await InParallel(returns.Concat(returns)));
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
            () => Restock(screws, 3),
            () => Consume(screws, 2),
            () => _db.Use<IInventoryService>(s => s.SetItemPublicAsync(screws, i % 2 == 0))
        }));

        Assert.Equal(15, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(115, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task AFailureInTheMiddle_LeavesNothingBehindAndSendsNothing()
    {
        var (drill, screws, kit) = await AddKitAsync(drills: 5, screws: 20);
        var open = (await CheckOut(drill)).Id;
        _db.Messages.Queued.Clear();
        _db.Failure.On = true;

        Func<Task>[] actions =
        [
            () => CheckOut(drill), () => CheckIn(open), () => CheckOutKit(kit), () => Consume(screws), () => Restock(screws), () => SendToMaintenance(drill, 1)
        ];
        foreach (var action in actions) await Assert.ThrowsAsync<IOException>(action);

        Assert.Equal(1, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(0, (await _db.ItemAsync<ReusableItem>(drill)).OutForMaintenanceCount);
        Assert.Equal(20, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Equal(0, await _db.Read(db => db.KitCheckouts.CountAsync()));
        Assert.Equal(0, await _db.Read(db => db.StockMovements.CountAsync()));
        Assert.Empty(await _db.DifferencesAsync());
        Assert.Empty(_db.Messages.Queued);
    }

    [Fact]
    public async Task ARefusedChange_IsNotStoredByTheNextOneInTheSameRequest()
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await _db.Use<ICheckoutService>(async s =>
        {
            _db.Failure.On = true;
            await Assert.ThrowsAsync<IOException>(() => s.CheckOutAsync(new CheckOutItemDto(drill, "Sam", 2, null), 1, "alex"));
            _db.Failure.On = false;
            await s.CheckOutAsync(new CheckOutItemDto(drill, "Kim", 1, null), 1, "alex");
        });

        Assert.Equal(1, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal("Kim", Assert.Single(await _db.Read(db => db.CheckoutRecords.ToListAsync())).CheckedOutBy);
    }

    [Fact]
    public async Task MessagesAreQueuedWithTheChange_AndAFailedMessageFailsIt()
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await CheckIn((await CheckOut(drill, 2)).Id);
        Assert.Equal(["push.checkout:2", "item.checkout", "push.checkin:2", "item.checkin"], _db.Messages.Queued);

        _db.Messages.Fails = true;
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => CheckOut(drill));
        Assert.Equal(0, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AChangeInsideAnother_IsOnlySavedTogetherWithIt(bool secondFails)
    {
        var drill = await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 });

        await _db.Use<IServiceProvider>(async services =>
        {
            var checkouts = services.GetRequiredService<ICheckoutService>();
            var both = services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
            {
                await checkouts.CheckOutAsync(new CheckOutItemDto(drill, "Sam", 1, null), 1, "alex");
                Assert.Empty(_db.Messages.Queued);
                // Handling the error here must not save the first half.
                try { await checkouts.CheckOutAsync(new CheckOutItemDto(drill, "Sam", secondFails ? 9 : 1, null), 1, "alex"); }
                catch (InvalidOperationException) { }
            });
            if (secondFails) await Assert.ThrowsAsync<InvalidOperationException>(() => both);
            else await both;
        });

        Assert.Equal(secondFails ? 0 : 2, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Equal(secondFails ? 0 : 4, _db.Messages.Queued.Count);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-3)]
    public async Task QuantitiesBelowOne_AreRefused(int quantity)
    {
        var (drill, screws, kit) = await AddKitAsync(drills: 5, screws: 20);

        Func<Task>[] actions =
        [
            () => CheckOut(drill, quantity), () => Consume(screws, quantity), () => Restock(screws, quantity),
            () => CheckOutKit(kit, quantity), () => SendToMaintenance(drill, quantity)
        ];
        foreach (var action in actions)
            Assert.Equal("Quantity must be at least 1.", (await Assert.ThrowsAsync<InvalidOperationException>(action)).Message);

        Assert.Equal(20, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
    }

    [Fact]
    public async Task AHugeNumberOfKits_IsReportedAsShort()
    {
        var (_, _, kit) = await AddKitAsync(drills: 5, screws: 20);

        Assert.False((await CheckOutKit(kit, int.MaxValue)).Completed);
        Assert.Equal(0, await _db.Read(db => db.KitCheckouts.CountAsync()));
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
        var (drill, _, kit) = await AddKitAsync(drills: 5, screws: 20);
        await CheckOutKit(kit, 2);
        var checkout = await _db.Read(db => db.KitCheckouts.SingleAsync());
        await _db.Use<IKitService>(s => s.MarkKitLostAsync(checkout.Id, 1, "alex"));
        Assert.Equal(["push.checkout:2", "push.lost:2"], _db.Messages.Queued.Where(m => m.StartsWith("push.")));
        await _db.Use<IInventoryService>(s => s.DeleteItemAsync(kit, 1, "alex"));

        Assert.Equal(0, await _db.Read(db => db.KitCheckouts.CountAsync()));
        Assert.Empty(await _db.DifferencesAsync());
        var record = await _db.Read(db => db.CheckoutRecords.SingleAsync());
        await _db.Use<ICheckoutService>(s => s.MarkFoundAsync(new MarkFoundDto(record.Id, null), 1, "alex"));
        await CheckIn(record.Id);
        Assert.Equal(5, (await _db.ItemAsync<ReusableItem>(drill)).AvailableQuantity);
    }

    [Fact]
    public async Task UnusedKitStock_ComesBack_EvenIfTheItemBecameReusable()
    {
        var (_, screws, kit) = await AddKitAsync(drills: 5, screws: 20);
        await CheckOutKit(kit, 2);
        var checkout = await _db.Read(db => db.KitCheckouts.SingleAsync());
        await _db.Use<IInventoryService>(s => s.ConvertItemTypeAsync(screws, 1, "alex"));

        await _db.Use<IKitService>(s => s.CheckInKitAsync(checkout.Id, [new KitConsumableUsageDto(screws, 1)], false, 1, "alex"));
        Assert.Equal(["push.checkout:2", "push.checkin:2"], _db.Messages.Queued.Where(m => m.StartsWith("push.")));
        Assert.Equal(19, (await _db.ItemAsync<ReusableItem>(screws)).Quantity);
    }

    [Fact]
    public async Task ConvertingBack_TakesTheMaintenanceCountFromTheOpenVisits()
    {
        var pump = await _db.AddAsync(new ReusableItem { Name = "Pump", Quantity = 5 });
        await SendToMaintenance(pump, 2);
        // What an older version left behind: converted while two were away, and returned afterwards.
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlAsync($"UPDATE InventoryItems SET ItemType = 0 WHERE Id = {pump}"));
        await _db.Use<IMaintenanceService>(s => s.ReturnAsync(pump, null, 1, "alex"));

        await _db.Use<IInventoryService>(s => s.ConvertItemTypeAsync(pump, 1, "alex"));

        Assert.Equal(5, (await _db.ItemAsync<ReusableItem>(pump)).AvailableQuantity);
    }
}
