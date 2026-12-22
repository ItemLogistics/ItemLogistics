using System.Globalization;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

public class CheckoutListTests : IAsyncLifetime
{
    private static readonly DateTime Now = new(2026, 3, 31, 12, 0, 0, DateTimeKind.Utc);

    private readonly StockDatabase _db = new();
    private int _acme, _other;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        var drill  = await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "DR-1", Location = "Shelf 4", Quantity = 20 });
        var ladder = await _db.AddAsync(new ReusableItem { Name = "Ladder", SKU = "LA-1", Quantity = 20 });
        var kit    = await _db.AddAsync(new KitItem { Name = "Install kit" });
        await _db.Use<AppDbContext>(async db =>
        {
            var acme  = new Client { FirstName = "Acme" };
            var other = new Client { FirstName = "Müller", LastName = "GmbH" };
            var group = new KitCheckout { KitItemId = kit, CheckedOutBy = "Sam" };
            db.AddRange(acme, other, group);
            await db.SaveChangesAsync();
            (_acme, _other) = (acme.Id, other.Id);

            CheckoutRecord Record(string who, int item, int daysAgo, int? client) => new()
                { CheckedOutBy = who, InventoryItemId = item, ClientId = client, CheckedOutAt = Now.AddDays(-daysAgo) };
            var longOut  = Record("Long", drill, 400, acme.Id);
            var kitPart  = Record("Kit", ladder, 2, acme.Id);
            kitPart.KitCheckoutId = group.Id;
            kitPart.JobNumber = "J-7";
            var returned = Record("Back", drill, 60, acme.Id);
            returned.CheckedInAt = new DateTime(2026, 3, 9, 23, 30, 0, DateTimeKind.Utc);
            var oldReturn = Record("Old", drill, 300, other.Id);
            oldReturn.CheckedInAt = Now.AddDays(-200);
            var lost = Record("Lost", ladder, 20, other.Id);
            (lost.IsLost, lost.CheckedInAt) = (true, Now.AddDays(-10));
            var gone = Record("Gone", ladder, 90, other.Id);
            (gone.CheckedInAt, gone.WrittenOffAt, gone.WrittenOffBy) = (Now.AddDays(-80), Now.AddDays(-5), "kim");
            db.AddRange(longOut, kitPart, returned, oldReturn, lost, gone);
            await db.SaveChangesAsync();
        });
    }

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private Task<IReadOnlyList<CheckoutRow>> List(CheckoutFilter filter, string zone = "UTC") => _db.Use<AppDbContext, IReadOnlyList<CheckoutRow>>(db =>
        new CheckoutListService(new Infrastructure.Repositories.CheckoutRepository(db), new Infrastructure.Repositories.InventoryRepository(db),
            new Infrastructure.Repositories.ClientRepository(db), new Infrastructure.Repositories.KitRepository(db),
            new Infrastructure.Repositories.StockMovementRepository(db),
            new FixedZoneClock(zone), new FakeTimeProvider { Now = new DateTimeOffset(Now) }).GetAsync(filter));

    private async Task<string> Names(CheckoutFilter filter, string zone = "UTC") => string.Join(' ', (await List(filter, zone)).Select(r => r.CheckedOutBy));

    [Theory]
    [InlineData(CheckoutState.Out, "Long Kit")]
    [InlineData(CheckoutState.Returned, "Back Old")]
    [InlineData(CheckoutState.Lost, "Lost")]
    [InlineData(CheckoutState.WrittenOff, "Gone")]
    [InlineData(CheckoutState.All, "Kit Long Gone Lost Back Old")]
    public async Task EachState_ShowsItsCheckouts(CheckoutState show, string expected) =>
        Assert.Equal(expected, await Names(new CheckoutFilter(show)));

    [Fact]
    public async Task ThePeriod_CountsFromTheEnd_AndNeverHidesWhatIsStillOut()
    {
        var day = new DateTime(2026, 3, 9);

        Assert.Equal("Back", await Names(new CheckoutFilter(CheckoutState.Returned, FromDay: day, ToDay: day)));
        Assert.Equal("Kit Long Gone Lost Back", await Names(new CheckoutFilter(CheckoutState.All, FromDay: day)));
        Assert.Equal("Kit Long Old", await Names(new CheckoutFilter(CheckoutState.All, ToDay: day.AddDays(-1))));
    }

    [Fact]
    public async Task ThePeriod_UsesTheTimeZoneOfTheSettings()
    {
        var tenth = new DateTime(2026, 3, 10);

        Assert.Equal("", await Names(new CheckoutFilter(CheckoutState.Returned, FromDay: tenth, ToDay: tenth)));
        Assert.Equal("Back", await Names(new CheckoutFilter(CheckoutState.Returned, FromDay: tenth, ToDay: tenth), "Europe/Berlin"));
    }

    [Fact]
    public async Task TheNumbersOfAClient_AreTheSameAsInTheReport()
    {
        var window = await List(new CheckoutFilter(CheckoutState.All, _other));

        foreach (var state in new[] { CheckoutState.Out, CheckoutState.Returned, CheckoutState.Lost, CheckoutState.WrittenOff })
            Assert.Equal(window.Where(r => r.Standing == CheckoutStanding.Of(state)).Select(r => r.Id), (await List(new CheckoutFilter(state, _other))).Select(r => r.Id));
        Assert.Equal(3, window.Count);
        Assert.Equal("Kit Long Back", await Names(new CheckoutFilter(CheckoutState.All, _acme)));
    }

    [Theory]
    [InlineData("dril", "Long")]
    [InlineData("la-1", "Kit")]
    [InlineData("INSTALL", "Kit")]
    [InlineData("j-7", "Kit")]
    [InlineData("shelf 4", "Long")]
    [InlineData("lon", "Long")]
    [InlineData("acme", "Long Kit")]
    public async Task TheText_IsFoundInEveryColumn(string text, string expected) =>
        Assert.Equal(expected, await Names(new CheckoutFilter(Text: text)));

    [Fact]
    public async Task OnlyWhatIsStillOut_CanBeOverdue()
    {
        Assert.Equal("Long", await Names(new CheckoutFilter(OnlyOverdue: true)));
        Assert.Equal("", await Names(new CheckoutFilter(CheckoutState.Lost, OnlyOverdue: true)));
    }

    [Fact]
    public async Task APartOfAKit_NamesItsKit()
    {
        var rows = await List(new CheckoutFilter());

        Assert.Equal([null, "Install kit"], rows.Select(r => r.KitName));
        Assert.Equal([400, 2], rows.Select(r => r.DaysOut));
    }

    // As Node leaves the records when 2 of 5 pieces come back (server/src/stock/move.ts): a copy that is returned, and the rest
    [Fact]
    public async Task AfterAPartialReturn_TheJobReportAndTheClientHistoryStillAddUp()
    {
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlAsync($"""
            INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, ClientId, JobNumber)
                SELECT i.Id, 'Müller GmbH', p.column1, '2026-03-30 08:00:00', p.column2, 0, {_other}, 'J-100'
                FROM InventoryItems i, (VALUES (3, NULL), (2, '2026-03-31 08:00:00')) p WHERE i.Name = 'Drill'
            """));

        var job = Assert.Single(await _db.Use<IJobReportService, IReadOnlyList<JobSummaryDto>>(s => s.GetAsync(new JobReportFilter(JobNumber: "J-100"))));
        var lines = Assert.Single(job.Reusables).Checkouts;
        Assert.Equal([("Checked out", 3), ("Returned", 2)], lines.Select(l => (l.Standing, l.Quantity)).Order());
        Assert.All(lines, l => Assert.Equal("Müller GmbH", l.Client));

        var history = (await List(new CheckoutFilter(CheckoutState.All, _other))).Where(r => r.JobNumber == "J-100").ToList();
        Assert.Equal([2, 3], history.Select(r => r.Quantity).Order());
        Assert.All(history, r => Assert.Equal("Müller GmbH", r.ClientName));
        Assert.Equal(3, Assert.Single(await List(new CheckoutFilter(CheckoutState.Out, _other))).Quantity);
    }

    [Fact]
    public async Task TheExport_UsesTheSeparatorOfTheLanguage()
    {
        var rows = await List(new CheckoutFilter(CheckoutState.WrittenOff));
        var before = CultureInfo.CurrentCulture;
        try
        {
            CultureInfo.CurrentCulture = new CultureInfo("en");
            Assert.Equal("Client,Person,Item,SKU,Quantity,Status,CheckedOut (UTC),Ended (UTC),Job,Notes,Kit\n"
                + "Müller GmbH,Gone,Ladder,LA-1,1,Written off,2025-12-31 12:00,2026-03-26 12:00,,,\n", CheckoutListCsv.Write(rows).ReplaceLineEndings("\n"));

            CultureInfo.CurrentCulture = new CultureInfo("de");
            Assert.Equal("Müller GmbH;Gone;\"a;b\";LA-1;1;Written off;2025-12-31 12:00;2026-03-26 12:00;;;",
                CheckoutListCsv.Write(rows.Select(r => r with { ItemName = "a;b" })).ReplaceLineEndings("\n").Split('\n')[1]);
        }
        finally { CultureInfo.CurrentCulture = before; }
    }
}
