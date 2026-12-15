using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;

namespace InventoryStore.Tests;

public class WriteOffTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();
    private int _drill;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        _drill = await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "DR-1", Quantity = 5 });
    }

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private async Task<int> LoseAsync(int quantity = 1, string? job = null)
    {
        var record = await _db.Use<ICheckoutService, CheckoutRecordDto>(
            s => s.CheckOutAsync(new CheckOutItemDto(_drill, "Sam", quantity, null, null, job), 1, "alex"));
        await _db.Use<ICheckoutService>(s => s.MarkLostAsync(new MarkLostDto(record.Id, null), 1, "alex"));
        return record.Id;
    }

    private Task<CheckoutRecordDto> WriteOff(int record, string? notes = null) =>
        _db.Use<ICheckoutService, CheckoutRecordDto>(s => s.WriteOffAsync(new WriteOffDto(record, notes), 1, "kim"));
    private Task<ReusableItem> Drill() => _db.ItemAsync<ReusableItem>(_drill);
    private Task<LostItemsReportDto> Report(DateTime? from = null, DateTime? to = null) =>
        _db.Use<IReportService, LostItemsReportDto>(s => s.GetWrittenOffReportAsync(from, to));

    [Fact]
    public async Task WritingOff_LowersTheQuantityAndKeepsTheAvailableNumber()
    {
        var record = await LoseAsync(2);
        Assert.Equal((5, 2, 3), ((await Drill()).Quantity, (await Drill()).LostCount, (await Drill()).AvailableQuantity));

        await WriteOff(record);

        Assert.Equal((3, 0, 3), ((await Drill()).Quantity, (await Drill()).LostCount, (await Drill()).AvailableQuantity));
        Assert.Empty(await _db.DifferencesAsync());
        Assert.Empty((await _db.Use<IReportService, LostItemsReportDto>(s => s.GetLostItemsReportAsync())).Items);
        Assert.Contains("item.writtenoff", _db.Messages.Sent);
    }

    [Fact]
    public async Task TheRecord_SaysWhoWroteItOffAndWhen()
    {
        var result = await WriteOff(await LoseAsync(job: "J-7"), "fell into the river");

        Assert.Equal("kim", result.WrittenOffBy);
        Assert.InRange(result.WrittenOffAt!.Value, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow);
        var row = Assert.Single((await Report()).Items);
        Assert.Equal(("Drill", "Sam", "J-7", "fell into the river", "kim"),
            (row.ItemName, row.LastCheckedOutBy, row.JobNumber, row.Notes, row.WrittenOffBy));
        var job = Assert.Single(await _db.Use<IJobReportService, IReadOnlyList<JobSummaryDto>>(s => s.GetAsync()));
        Assert.Equal((0, 1), (job.LostUnits, job.WrittenOffUnits));
    }

    [Fact]
    public async Task OnlyALostPiece_CanBeWrittenOff_AndOnlyOnce()
    {
        var active = await _db.Use<ICheckoutService, CheckoutRecordDto>(
            s => s.CheckOutAsync(new CheckOutItemDto(_drill, "Sam", 1, null), 1, "alex"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => WriteOff(active.Id));

        var record = await LoseAsync();
        await WriteOff(record);

        var refused = new Func<ICheckoutService, Task>[]
        {
            s => s.WriteOffAsync(new WriteOffDto(record, null), 1, "alex"),
            s => s.MarkFoundAsync(new MarkFoundDto(record, null), 1, "alex"),
            s => s.MarkLostAsync(new MarkLostDto(record, null), 1, "alex"),
            s => s.CheckInAsync(new CheckInItemDto(record, null), 1, "alex")
        };
        foreach (var action in refused)
            Assert.StartsWith("This was written off.", (await Assert.ThrowsAsync<InvalidOperationException>(() => _db.Use(action))).Message);
        Assert.Equal(4, (await Drill()).Quantity);
    }

    [Fact]
    public async Task SeveralPeopleAtTheSameTime_WriteItOffOnce()
    {
        var record = await LoseAsync();

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(async () =>
        {
            try { await WriteOff(record); return true; }
            catch (InvalidOperationException) { return false; }
        })));

        Assert.Single(results, done => done);
        Assert.Equal(4, (await Drill()).Quantity);
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task ThePeriod_CountsBothDaysInFull()
    {
        var record = await LoseAsync();
        await WriteOff(record);
        await _db.Use<AppDbContext>(async db =>
        {
            (await db.CheckoutRecords.FindAsync(record))!.WrittenOffAt = new DateTime(2026, 3, 31, 23, 30, 0, DateTimeKind.Utc);
            await db.SaveChangesAsync();
        });

        Assert.Single((await Report(new DateTime(2026, 3, 1), new DateTime(2026, 3, 31))).Items);
        Assert.Single((await Report(new DateTime(2026, 3, 31))).Items);
        Assert.Empty((await Report(new DateTime(2026, 4, 1))).Items);
        Assert.Empty((await Report(null, new DateTime(2026, 3, 30))).Items);
    }

    [Fact]
    public async Task ADatabaseFromBefore_GetsTheNewColumns()
    {
        await using (var old = new SqliteConnection($"Data Source={_db.File}"))
        {
            await old.OpenAsync(TestContext.Current.CancellationToken);
            foreach (var column in new[] { "WrittenOffAt", "WrittenOffBy" })
            {
                await using var drop = old.CreateCommand();
                drop.CommandText = $"ALTER TABLE CheckoutRecords DROP COLUMN {column}";
                await drop.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
            }
        }

        await _db.Use<DatabaseInitializer>(i => i.InitializeAsync());

        await WriteOff(await LoseAsync());
        Assert.Equal(4, (await Drill()).Quantity);
    }

    [Fact]
    public void TheExport_HasOneLineForEachRecord()
    {
        var lost = new DateTime(2026, 3, 2, 9, 5, 0, DateTimeKind.Utc);
        var csv = LostReportCsv.Write(
        [
            new LostItemRow(1, "Drill, large", "A1", "DR-1", "=Sam", null, 2, lost, "J-7", "two\nlines", lost.AddDays(1), "kim"),
            new LostItemRow(2, "Lamp", null, null, "Kai", "Acme", 1, lost, null, null, null, null)
        ]);

        Assert.Equal(
            "Item,SKU,Location,Quantity,LastWith,Client,Job,Lost (UTC),WrittenOff (UTC),WrittenOffBy,Notes\n"
            + "\"Drill, large\",DR-1,A1,2,'=Sam,,J-7,2026-03-02 09:05,2026-03-03 09:05,kim,\"two\nlines\"\n"
            + "Lamp,,,1,Kai,Acme,,2026-03-02 09:05,,,\n", csv.ReplaceLineEndings("\n"));
    }
}
