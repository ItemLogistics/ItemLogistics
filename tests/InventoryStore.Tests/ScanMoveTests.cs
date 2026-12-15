using System.Reflection;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// "Scan several" in the Terminal: a list of scanned items booked in one step, on a real database.
public class ScanMoveTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();

    public ValueTask InitializeAsync() => _db.InitializeAsync();
    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private static ScanMoveRowDto Row(int item, int quantity = 1, int? record = null, bool moveAll = false) => new(item, quantity, record, moveAll);

    private Task<ScanMoveResultDto> Move(IEnumerable<ScanMoveRowDto> rows, int? shelf = null, string? to = null, int? client = null,
        string? job = null, string? id = null) =>
        _db.Use<IMoveService, ScanMoveResultDto>(s => s.MoveAsync(
            new ScanMoveDto(id ?? Guid.NewGuid().ToString(), rows.ToList(), shelf, to, client, job), 1, "alex"));

    private Task<int> Drill(int quantity = 10, string? location = "Shelf A", string name = "Drill", string? sku = null) =>
        _db.AddAsync(new ReusableItem { Name = name, Quantity = quantity, Location = location, SKU = sku });

    private Task<int> Screws(int quantity = 20, int minimum = 0) =>
        _db.AddAsync(new ConsumableItem { Name = "Screws", Quantity = quantity, MinimumQuantity = minimum, Location = "Shelf A" });

    private async Task<int> Shelf(string name)
    {
        var location = new Location { Name = name };
        await _db.Use<Infrastructure.Data.AppDbContext>(async db => { db.Locations.Add(location); await db.SaveChangesAsync(); });
        return location.Id;
    }

    private async Task<int> Client(string name, string? number = null)
    {
        var client = new Client { FirstName = name, Number = number };
        await _db.Use<Infrastructure.Data.AppDbContext>(async db => { db.Clients.Add(client); await db.SaveChangesAsync(); });
        return client.Id;
    }

    private Task<List<CheckoutRecord>> Records(int item) =>
        _db.Read(db => db.CheckoutRecords.Where(r => r.InventoryItemId == item).OrderBy(r => r.Id).ToListAsync());

    private Task<CheckoutRecordDto> CheckOut(int item, string who, int quantity, int? client = null, string? job = null) =>
        _db.Use<ICheckoutService, CheckoutRecordDto>(s => s.CheckOutAsync(new CheckOutItemDto(item, who, quantity, "fragile", client, job), 1, "alex"));

    [Fact]
    public async Task FiveItems_GoOutComeBackAndMoveInOneStep()
    {
        var items = new List<int>();
        for (var i = 0; i < 5; i++) items.Add(await Drill(name: $"Drill {i}"));
        var shelfB = await Shelf("Shelf B");

        var result = await Move(items.Select(i => Row(i, 2)), to: "Anna", job: "J-7");
        Assert.Equal(5, result.Rows);
        foreach (var item in items)
        {
            var record = Assert.Single(await Records(item));
            Assert.Equal(("Anna", 2, "J-7"), (record.CheckedOutBy, record.Quantity, record.JobNumber));
            Assert.Equal(2, (await _db.ItemAsync<ReusableItem>(item)).CheckedOutCount);
        }

        await Move(items.Select(i => Row(i, 2)));
        foreach (var item in items)
        {
            Assert.All(await Records(item), r => Assert.NotNull(r.CheckedInAt));
            Assert.Equal(0, (await _db.ItemAsync<ReusableItem>(item)).CheckedOutCount);
        }

        await Move(items.Select(i => Row(i)), shelf: shelfB);
        foreach (var item in items) Assert.Equal("Shelf B", (await _db.ItemAsync<ReusableItem>(item)).Location);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task OneBadRow_SavesNothing_AndNamesTheRowAndWhy()
    {
        var drills = new List<int>();
        for (var i = 0; i < 4; i++) drills.Add(await Drill(name: $"Drill {i}"));
        var short_ = await Drill(quantity: 2, name: "Saw");
        var screws = await Screws();
        _db.Messages.Sent.Clear();

        var rows = drills.Select(d => Row(d)).Append(Row(screws, 3)).Append(Row(short_, 5)).ToList();
        var error = await Assert.ThrowsAsync<ScanRowException>(() => Move(rows, to: "Anna"));

        Assert.Equal(5, error.Row);
        Assert.Equal("Only 2 available. Cannot check out 5.", error.Message);
        Assert.Equal(0, await _db.Read(db => db.CheckoutRecords.CountAsync()));
        Assert.Equal(20, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Equal(0, await _db.Read(db => db.StockMovements.CountAsync()));
        Assert.Empty(_db.Messages.Sent);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task TheSameRequestTwice_IsBookedOnce_AlsoAtTheSameTime()
    {
        var drill = await Drill();

        var first = await Move([Row(drill)], to: "Anna", id: "tap-1");
        var again = await Move([Row(drill)], to: "Anna", id: "tap-1");
        Assert.Equal(first.Rows, again.Rows);
        Assert.Equal(first.KitsBack, again.KitsBack);
        Assert.Single(await Records(drill));

        var parallel = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => Move([Row(drill, 2)], to: "Bea", id: "lost-answer"))));
        Assert.All(parallel, r => Assert.Equal(1, r.Rows));
        Assert.Equal(2, (await Records(drill)).Count);
        Assert.Equal(3, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);

        // Another list books again, and so does the same list after it was refused
        await Move([Row(drill)], to: "Anna", id: "tap-2");
        await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(drill, 99)], to: "Cem", id: "tap-3"));
        Assert.Equal(4, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task ReturningTwoOfFive_LeavesThreeOut_OnACopyOfEveryColumn()
    {
        var drill = await Drill();
        var client = await Client("Müller GmbH");
        var first = await CheckOut(drill, "Müller GmbH", 5, client, "J-100");

        await Move([Row(drill, 2)]);

        var records = await Records(drill);
        Assert.Equal(2, records.Count);
        var (rest, back) = (records.Single(r => r.Id == first.Id), records.Single(r => r.Id != first.Id));
        Assert.Equal((3, (DateTime?)null), (rest.Quantity, rest.CheckedInAt));
        Assert.Equal(2, back.Quantity);
        Assert.NotNull(back.CheckedInAt);
        foreach (var column in Columns().Where(c => c.Name is not (nameof(CheckoutRecord.Id) or nameof(CheckoutRecord.Quantity) or nameof(CheckoutRecord.CheckedInAt))))
            Assert.True(Equals(column.GetValue(rest), column.GetValue(back)), column.Name);
        Assert.Equal(3, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Empty(await _db.DifferencesAsync());
    }

    private static IEnumerable<PropertyInfo> Columns() => typeof(CheckoutRecord).GetProperties().Where(p => p.CanWrite);

    [Fact]
    public void ASplit_CopiesEveryField_AndChangesOnlyTheQuantity()
    {
        var record = new CheckoutRecord();
        var n = 1;
        // Every field gets a value of its own, also fields that are added later
        foreach (var column in Columns())
        {
            var type = Nullable.GetUnderlyingType(column.PropertyType) ?? column.PropertyType;
            object value = type == typeof(string) ? $"text {n}" : type == typeof(int) ? 10 + n
                : type == typeof(bool) ? true : type == typeof(DateTime) ? new DateTime(2026, 1, n, 0, 0, 0, DateTimeKind.Utc)
                : throw new NotSupportedException($"{column.Name}: add a value for {type.Name} to this test.");
            column.SetValue(record, value);
            n++;
        }
        var before = Columns().ToDictionary(c => c.Name, c => c.GetValue(record));

        var part = record.SplitOff(4);

        Assert.Equal(((int)before[nameof(CheckoutRecord.Quantity)]! - 4, 4, 0), (record.Quantity, part.Quantity, part.Id));
        foreach (var column in Columns().Where(c => c.Name is not (nameof(CheckoutRecord.Id) or nameof(CheckoutRecord.Quantity))))
        {
            Assert.Equal(before[column.Name], column.GetValue(part));
            Assert.Equal(before[column.Name], column.GetValue(record));
        }
        Assert.Throws<ArgumentOutOfRangeException>(() => record.SplitOff(record.Quantity));
    }

    [Fact]
    public async Task ReturningTwoOfFive_JobAndClientHistoryStillAddUp()
    {
        var drill = await Drill();
        var client = await Client("Müller GmbH");
        await Move([Row(drill, 5)], client: client, job: "J-100");
        await Move([Row(drill, 2)]);

        var job = Assert.Single(await _db.Use<IJobReportService, IReadOnlyList<JobSummaryDto>>(s => s.GetAsync(new JobReportFilter(JobNumber: "J-100"))));
        var lines = Assert.Single(job.Reusables).Checkouts;
        Assert.Equal(5, lines.Sum(l => l.Quantity));
        Assert.Equal(3, lines.Where(l => l.Standing == "Checked out").Sum(l => l.Quantity));
        Assert.Equal(2, lines.Where(l => l.Standing == "Returned").Sum(l => l.Quantity));
        Assert.All(lines, l => Assert.Equal("Müller GmbH", l.Client));

        var history = await _db.Use<ICheckoutListService, IReadOnlyList<CheckoutRow>>(s => s.GetAsync(new CheckoutFilter(CheckoutState.All, client)));
        Assert.Equal(5, history.Sum(r => r.Quantity));
        Assert.Equal(3, history.Where(r => r.CheckedInAt is null).Sum(r => r.Quantity));
        Assert.All(history, r => Assert.Equal(("J-100", "Müller GmbH"), (r.JobNumber, r.ClientName)));
        Assert.Equal(3, (await _db.Use<ICheckoutListService, IReadOnlyList<CheckoutRow>>(s => s.GetAsync(new CheckoutFilter(CheckoutState.Out, client)))).Sum(r => r.Quantity));
    }

    [Fact]
    public async Task OnePieceBackOntoShelfB_TheOthersStayOnShelfA()
    {
        var drill = await Drill(10, "Shelf A");
        await Shelf("Shelf A");
        var shelfB = await Shelf("Shelf B");
        await CheckOut(drill, "Anna", 3);

        await Move([Row(drill)], shelf: shelfB);

        var item = await _db.ItemAsync<ReusableItem>(drill);
        Assert.Equal(("Shelf A", 2), (item.Location, item.CheckedOutCount));
        Assert.Equal([2, 1], (await Records(drill)).Select(r => r.Quantity));

        // One tap to move all instead: the piece comes back and all pieces have their place on Shelf B
        await Move([Row(drill, moveAll: true)], shelf: shelfB);
        item = await _db.ItemAsync<ReusableItem>(drill);
        Assert.Equal(("Shelf B", 1), (item.Location, item.CheckedOutCount));
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task WhenNothingIsInStock_TheReturnSetsTheUsualPlace()
    {
        var drill = await Drill(3, "Shelf A");
        var shelfB = await Shelf("Shelf B");
        await CheckOut(drill, "Anna", 3);

        await Move([Row(drill, 3)], shelf: shelfB);

        Assert.Equal(("Shelf B", 0), ((await _db.ItemAsync<ReusableItem>(drill)).Location, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount));
    }

    [Fact]
    public async Task KitCheckIn_StillWorks_AfterItsPartsCameBackOneByOne()
    {
        var drill = await Drill(5);
        var saw = await Drill(5, name: "Saw");
        var screws = await Screws(20);
        var kit = new KitItem { Name = "Install kit" };
        kit.Components.Add(new KitComponent { ComponentItemId = drill, Quantity = 1 });
        kit.Components.Add(new KitComponent { ComponentItemId = saw, Quantity = 1 });
        kit.Components.Add(new KitComponent { ComponentItemId = screws, Quantity = 3 });
        var kitId = await _db.AddAsync(kit);
        await _db.Use<IKitService, KitActionResultDto>(s => s.CheckOutKitAsync(new KitActionDto(kitId, 2, "Anna", JobNumber: "J-5"), 1, "alex"));
        var kitCheckout = await _db.Read(db => db.KitCheckouts.SingleAsync());

        Assert.Empty((await Move([Row(drill)])).KitsBack);
        Assert.Empty((await Move([Row(drill)])).KitsBack);
        var back = Assert.Single((await Move([Row(saw, 2)])).KitsBack);
        Assert.Equal((kitId, "Install kit"), (back.KitId, back.Name));
        Assert.All(await Records(drill), r => Assert.Equal((kitCheckout.Id, "J-5"), (r.KitCheckoutId, r.JobNumber)));

        await _db.Use<IKitService>(s => s.CheckInKitAsync(kitCheckout.Id, [new KitConsumableUsageDto(screws, 2)], false, 1, "alex"));

        Assert.NotNull((await _db.Read(db => db.KitCheckouts.SingleAsync())).CheckedInAt);
        Assert.Equal(18, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        Assert.Equal(0, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task DuplicateSkus_AreAllFound_AndSeveralHoldersAreAsked()
    {
        var a = await Drill(name: "Drill red", sku: "DUP-1");
        var b = await Drill(name: "Drill blue", sku: "DUP-1");
        var found = await _db.Use<IScanService, ScanResultDto>(s => s.FindAsync("dup-1"));
        Assert.Equal([a, b], found.Items.Select(i => i.Id).Order());

        var anna = await CheckOut(a, "Anna", 1);
        await CheckOut(a, "Ben", 1);
        var error = await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(a)]));
        Assert.Equal("Several people have Drill red. Choose whose it is.", error.Message);

        await Move([Row(a, record: anna.Id)]);
        Assert.Equal(["Ben"], (await Records(a)).Where(r => r.CheckedInAt is null).Select(r => r.CheckedOutBy));
    }

    [Fact]
    public async Task ConsumablesToAPerson_AreUsedUpWithANote()
    {
        var screws = await Screws(20);
        var client = await Client("Müller GmbH", "K-1");

        await Move([Row(screws, 3)], to: "Anna", job: "J-1");
        await Move([Row(screws, 2)], to: "k-1");

        Assert.Equal(15, (await _db.ItemAsync<ConsumableItem>(screws)).Quantity);
        var used = await _db.Read(db => db.StockMovements.OrderBy(m => m.Id).ToListAsync());
        Assert.Equal(("Consume", 3, "Taken by Anna", "J-1", (int?)null), (used[0].ChangeType, used[0].Quantity, used[0].Notes, used[0].JobNumber, used[0].ClientId));
        Assert.Equal(("Taken by Müller GmbH", (int?)client), (used[1].Notes, used[1].ClientId));
    }

    [Fact]
    public async Task Kits_AreRefusedWithAHintToOpenThem()
    {
        var drill = await Drill();
        var kit = new KitItem { Name = "Install kit" };
        kit.Components.Add(new KitComponent { ComponentItemId = drill, Quantity = 1 });
        var kitId = await _db.AddAsync(kit);

        var error = await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(drill), Row(kitId)], to: "Anna"));

        Assert.Equal((1, "Install kit is a kit. Open the kit to check it out or return it."), (error.Row, error.Message));
        Assert.Empty(await Records(drill));
    }

    [Fact]
    public async Task ABatch_SendsOnePushMessage_ButWebhooksAndLowStockPerItem()
    {
        var items = new List<int>();
        for (var i = 0; i < 4; i++) items.Add(await Drill(name: $"Drill {i}"));
        var screws = await Screws(10, minimum: 9);
        var nails = await _db.AddAsync(new ConsumableItem { Name = "Nails", Quantity = 10, MinimumQuantity = 9 });
        _db.Messages.Sent.Clear();

        await Move(items.Select(i => Row(i)).Append(Row(screws, 2)).Append(Row(nails, 2)), to: "Anna");

        var sent = _db.Messages.Sent.ToList();
        Assert.Equal(["push.batch:4"], sent.Where(m => m.StartsWith("push.") && m != "push.lowstock"));
        Assert.Equal(2, sent.Count(m => m == "push.lowstock"));
        Assert.Equal(4, sent.Count(m => m == "item.checkout"));
        Assert.Equal(2, sent.Count(m => m == "item.consumed"));
        Assert.Equal(2, sent.Count(m => m == "item.lowstock"));

        _db.Messages.Sent.Clear();
        await Move(items.Select(i => Row(i)));
        Assert.Equal(["push.batch:4"], _db.Messages.Sent.Where(m => m.StartsWith("push.")));
        Assert.Equal(4, _db.Messages.Sent.Count(m => m == "item.checkin"));
    }

    [Fact]
    public async Task BrokenRows_AreRefusedWithTheirNumber_AndSaveNothing()
    {
        var drill = await Drill();

        foreach (var (row, message) in new (ScanMoveRowDto?, string)[]
        {
            (null, "This row is empty."),
            (new ScanMoveRowDto(0), "Item not found."),
            (new ScanMoveRowDto(drill, 0), "Quantity must be at least 1."),
            (new ScanMoveRowDto(drill, -3), "Quantity must be at least 1."),
            (new ScanMoveRowDto(drill, MoveService.MaxQuantity + 1L), $"Quantity must be at most {MoveService.MaxQuantity}."),
            (new ScanMoveRowDto(drill, 99_999_999_999), $"Quantity must be at most {MoveService.MaxQuantity}."),
        })
        {
            var error = await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(drill), row!], to: "Anna"));
            Assert.Equal((1, message), (error.Row, error.Message));
        }
        Assert.Empty(await Records(drill));
    }

    [Fact]
    public void ThePushOfABatch_HasOneLinePerItemAndPerson_AndStaysBelowNtfysLimit()
    {
        var pushes = Enumerable.Repeat(new ItemPush(PushKind.CheckOut, "Drill", "Anna", 1), 18)
            .Append(new ItemPush(PushKind.CheckOut, "Drill", "Ben", 2))
            .Append(new ItemPush(PushKind.CheckIn, "Drill", "Anna", 3))
            .ToList();
        Assert.Equal("Anna checked out 18x Drill\nBen checked out 2x Drill\nAnna returned 3x Drill", BatchPush.Body(pushes));

        var many = Enumerable.Range(1, 200).Select(i => new ItemPush(PushKind.CheckOut, $"Cordless screwdriver set number {i} with case", "Müller Gebäudetechnik GmbH", 1)).ToList();
        var body = BatchPush.Body(many);
        var lines = body.Split('\n');
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(body) <= 4096, $"{System.Text.Encoding.UTF8.GetByteCount(body)} bytes");
        Assert.Equal($"…and {200 - (lines.Length - 1)} more", lines[^1]);
        Assert.Equal("Müller Gebäudetechnik GmbH checked out 1x Cordless screwdriver set number 1 with case", lines[0]);

        // Right at the limit, nothing is cut
        var exact = BatchPush.Body(many.Take(3), maxBytes: BatchPush.Body(many.Take(3), int.MaxValue).Length + 30);
        Assert.Equal(3, exact.Split('\n').Length);
    }

    [Fact]
    public async Task AtMost200Rows()
    {
        var drill = await Drill(quantity: 300);

        await Move(Enumerable.Repeat(Row(drill), 200), to: "Anna");
        Assert.Equal(200, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Move(Enumerable.Repeat(Row(drill), 201), to: "Anna"));
        Assert.IsNotType<ScanRowException>(error);
        Assert.Equal("At most 200 items can be booked at once.", error.Message);
        Assert.Equal(200, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount);
    }

    [Fact]
    public async Task WithoutAPlace_OnlyWhatIsOutCanComeBack()
    {
        var drill = await Drill();
        var error = await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(drill)]));
        Assert.Equal("Drill is not checked out. Scan a shelf or enter who gets it.", error.Message);

        await CheckOut(drill, "Anna", 2);
        error = await Assert.ThrowsAsync<ScanRowException>(() => Move([Row(drill, 3)]));
        Assert.Equal("Anna has only 2 of them.", error.Message);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Move([Row(drill)], shelf: 999));
    }
}
