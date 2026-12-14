using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

// Job J-1 went to two clients, J-2 only to Müller, and on J-3 only screws were used.
public class JobReportFilterTests
{
    private static readonly DateTime Monday = new(2026, 3, 2, 9, 0, 0, DateTimeKind.Utc);

    private readonly FakeInventoryRepository _inventory = new();
    private readonly RecordingCheckoutRepository _checkouts = new();
    private readonly RecordingStockMovementRepository _movements = new();
    private readonly FakeKitRepository _kits = new();
    private readonly FakeClientRepository _clients = new();

    public JobReportFilterTests()
    {
        _inventory.Items.AddRange(
        [
            new ReusableItem { Id = 1, Name = "Drill", SKU = "DR-100" },
            new ReusableItem { Id = 2, Name = "Ladder", SKU = "LA-200" },
            new ConsumableItem { Id = 3, Name = "Screws", SKU = "SC-300" }
        ]);
        _clients.Clients.AddRange([new Client { Id = 1, FirstName = "Müller", LastName = "GmbH" }, new Client { Id = 2, FirstName = "Acme" }]);

        Add("J-1", item: 1, who: "Sam", client: 1, quantity: 2);
        Add("J-1", item: 1, who: "Kim", client: 2, quantity: 1, lost: true);
        Add("J-1", item: 2, who: "Kim", client: 2, quantity: 1, returned: true);
        Add("J-2", item: 2, who: "müller gmbh", client: null, quantity: 1, writtenOff: true);
        Use("J-1", 10);
        Use("J-2", 20);
        Use("J-3", 30);
    }

    private void Add(string job, int item, string who, int? client, int quantity, bool returned = false, bool lost = false, bool writtenOff = false) =>
        _checkouts.Records.Add(new CheckoutRecord
        {
            JobNumber = job, InventoryItemId = item, CheckedOutBy = who, ClientId = client, Quantity = quantity, CheckedOutAt = Monday,
            IsLost = lost, CheckedInAt = returned || lost || writtenOff ? Monday.AddHours(2) : null, WrittenOffAt = writtenOff ? Monday.AddDays(1) : null
        });

    private void Use(string job, int quantity) => _movements.Movements.Add(new StockMovement
        { JobNumber = job, InventoryItemId = 3, ChangeType = "Consume", Quantity = quantity, Timestamp = Monday.AddHours(1) });

    private Task<IReadOnlyList<JobSummaryDto>> Report(JobReportFilter filter) =>
        new JobReportService(_inventory, _checkouts, _movements, _kits, _clients, new FakeTimeProvider { Now = new DateTimeOffset(Monday.AddDays(3)) }).GetAsync(filter);

    // One line for each thing shown, as on the page
    private async Task<string[]> Lines(JobReportFilter filter) => (await Report(filter)).SelectMany(job =>
            job.Reusables.SelectMany(r => r.Checkouts.Select(c => $"{job.JobNumber} {r.ItemName} {c.Quantity} {c.Standing}"))
                .Concat(job.Consumables.Select(c => $"{job.JobNumber} {c.ItemName} {c.QuantityUsed} Used")))
        .Order(StringComparer.Ordinal).ToArray();

    [Theory]
    [InlineData(JobLines.Reusable, "J-1 Drill 1 Lost|J-1 Drill 2 Checked out|J-1 Ladder 1 Returned|J-2 Ladder 1 Written off")]
    [InlineData(JobLines.Out, "J-1 Drill 2 Checked out")]
    [InlineData(JobLines.Returned, "J-1 Ladder 1 Returned")]
    [InlineData(JobLines.Lost, "J-1 Drill 1 Lost")]
    [InlineData(JobLines.WrittenOff, "J-2 Ladder 1 Written off")]
    [InlineData(JobLines.Used, "J-1 Screws 10 Used|J-2 Screws 20 Used|J-3 Screws 30 Used")]
    public async Task EachKind_ShowsOnlyItsLines(JobLines show, string expected) =>
        Assert.Equal(expected.Split('|'), await Lines(new JobReportFilter(Show: show)));

    [Fact]
    public async Task WithoutAFilter_EverythingIsShown()
    {
        Assert.True(new JobReportFilter().IsEmpty);
        Assert.Equal(7, (await Lines(new JobReportFilter())).Length);
    }

    [Fact]
    public async Task AClient_IsFoundByThePickedAndByTheTypedName() =>
        Assert.Equal(["J-1 Drill 2 Checked out", "J-2 Ladder 1 Written off", "J-2 Screws 20 Used"], await Lines(new JobReportFilter(Client: "MÜLLER")));

    [Fact]
    public async Task UsedItems_AreShownForAClientOnlyIfTheWholeJobWentThere()
    {
        Assert.DoesNotContain(await Lines(new JobReportFilter(Client: "Acme")), line => line.Contains("Screws"));
        Assert.Equal(["J-2 Screws 20 Used"], await Lines(new JobReportFilter(Client: "Müller", Show: JobLines.Used)));
    }

    [Fact]
    public async Task AKitOfUsedItemsOnly_CountsForItsClient()
    {
        _kits.Checkout = new KitCheckout { JobNumber = "j-2", CheckedOutBy = "Lee", ClientId = 2 };
        Assert.Empty(await Lines(new JobReportFilter(Client: "Müller", Show: JobLines.Used)));

        _kits.Checkout = new KitCheckout { JobNumber = "J-3", CheckedOutBy = "Lee", ClientId = 2 };
        Assert.Equal(["J-3 Screws 30 Used"], await Lines(new JobReportFilter(Client: "acme", Show: JobLines.Used)));
        Assert.Equal(["J-3 Screws 30 Used"], await Lines(new JobReportFilter(Client: "Lee")));
    }

    [Fact]
    public async Task TheJobNumber_IsFoundByAPart()
    {
        Assert.Equal(["J-3 Screws 30 Used"], await Lines(new JobReportFilter(JobNumber: "-3")));
        Assert.Empty(await Lines(new JobReportFilter(JobNumber: "J-4")));
    }

    [Theory]
    [InlineData("ladd")]
    [InlineData("la-200")]
    public async Task AnItem_IsFoundByNameAndSku(string text) =>
        Assert.Equal(["J-1 Ladder 1 Returned", "J-2 Ladder 1 Written off"], await Lines(new JobReportFilter(Item: text)));

    [Fact]
    public async Task AllFiltersTogether_AndTheSumsCountWhatIsShown()
    {
        Assert.Equal(["J-1 Drill 1 Lost"], await Lines(new JobReportFilter("acme", "j-1", "drill", JobLines.Lost)));

        var job = Assert.Single(await Report(new JobReportFilter(Client: "Sam")));
        Assert.Equal(0, job.LostUnits);
        Assert.Equal(1, Assert.Single(job.Reusables).TimesCheckedOut);
        Assert.Equal("Müller GmbH", job.Reusables[0].Checkouts[0].Client);
        Assert.Equal(Monday.AddHours(2), job.LastActivityAt);
    }

    [Fact]
    public async Task TheExport_ContainsTheSameLines()
    {
        var csv = JobReportCsv.Write(await Report(new JobReportFilter(Show: JobLines.Lost)));

        Assert.Equal("J-1,Drill,Reusable,1,Kim,2026-03-02 09:00,2026-03-02 11:00,120,Lost,Acme", Assert.Single(csv.ReplaceLineEndings("\n").Trim().Split('\n').Skip(1)));
    }

    [Fact]
    public async Task UsedItems_WithTheirOwnClient_AreShownForThisClientOnly()
    {
        _movements.Movements.Add(new StockMovement { JobNumber = "J-3", InventoryItemId = 3, ChangeType = "Consume", Quantity = 4, Timestamp = Monday, ClientId = 1 });
        _movements.Movements.Add(new StockMovement { JobNumber = "J-3", InventoryItemId = 3, ChangeType = "Consume", Quantity = 6, Timestamp = Monday, ClientId = 2 });

        Assert.Equal(["J-2 Screws 20 Used", "J-3 Screws 4 Used"], await Lines(new JobReportFilter(Client: "müller", Show: JobLines.Used)));
        Assert.Equal(["J-3 Screws 6 Used"], await Lines(new JobReportFilter(Client: "acme", Show: JobLines.Used)));
        Assert.Equal([null, "Acme", "Müller GmbH"], (await Report(new JobReportFilter(JobNumber: "J-3"))).Single().Consumables.Select(c => c.Client));
    }

    [Fact]
    public async Task ADeletedClient_KeepsItsNameForUsedItems()
    {
        _movements.Movements.Add(new StockMovement { JobNumber = "J-3", InventoryItemId = 3, ChangeType = "Consume", Quantity = 4, Timestamp = Monday, ClientId = 9, UsedBy = "Gone" });

        _movements.Movements.Add(new StockMovement { JobNumber = "J-3", InventoryItemId = 3, ChangeType = "Consume", Quantity = 6, Timestamp = Monday, ClientId = 2, UsedBy = "Acme" });

        Assert.Equal(["J-3 Screws 4 Used"], await Lines(new JobReportFilter(Client: "gone")));
        Assert.Equal([null, "Acme", "Gone"], (await Report(new JobReportFilter(JobNumber: "J-3"))).Single().Consumables.Select(c => c.Client));
    }

    [Fact]
    public async Task AClient_IsFoundByTheCustomerNumber()
    {
        _clients.Clients[1].Number = "K-200";

        Assert.Equal(["J-1 Drill 1 Lost", "J-1 Ladder 1 Returned"], await Lines(new JobReportFilter(Client: "k-200")));
    }

    // As with reusable items, only a client from the list is named as the client
    [Fact]
    public async Task ATypedBorrowerOfAKit_IsNoClientButCanBeFound()
    {
        _movements.Movements.Add(new StockMovement { JobNumber = "J-5", InventoryItemId = 3, ChangeType = "Consume", Quantity = 4, Timestamp = Monday, UsedBy = "Alex" });

        Assert.Null((await Report(new JobReportFilter(Client: "alex"))).Single().Consumables.Single().Client);
    }
}
