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

    // Node loses and writes off (server/src/stock/records.ts, #65 step 10a); here only what the reports read of it.
    private Task<int> WrittenOffAsync(string? job = null, string? notes = null) => _db.Use<AppDbContext, int>(async db =>
    {
        var now = DateTime.UtcNow;
        var record = db.CheckoutRecords.Add(new() { InventoryItemId = _drill, CheckedOutBy = "Sam", Quantity = 1, JobNumber = job, Notes = notes,
            CheckedOutAt = now, CheckedInAt = now, WrittenOffAt = now, WrittenOffBy = "kim" });
        await db.SaveChangesAsync();
        return record.Entity.Id;
    });
    private Task<LostItemsReportDto> Report(DateTime? from = null, DateTime? to = null) =>
        _db.Use<IReportService, LostItemsReportDto>(s => s.GetWrittenOffReportAsync(from, to));

    [Fact]
    public async Task TheReports_NameWhoWroteItOff()
    {
        await WrittenOffAsync("J-7", "fell into the river");

        Assert.Empty((await _db.Use<IReportService, LostItemsReportDto>(s => s.GetLostItemsReportAsync())).Items);
        var row = Assert.Single((await Report()).Items);
        Assert.Equal(("Drill", "Sam", "J-7", "fell into the river", "kim"),
            (row.ItemName, row.LastCheckedOutBy, row.JobNumber, row.Notes, row.WrittenOffBy));
        var job = Assert.Single(await _db.Use<IJobReportService, IReadOnlyList<JobSummaryDto>>(s => s.GetAsync()));
        Assert.Equal((0, 1), (job.LostUnits, job.WrittenOffUnits));
    }

    [Fact]
    public async Task ThePeriod_CountsBothDaysInFull()
    {
        var record = await WrittenOffAsync();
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
