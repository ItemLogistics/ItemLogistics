using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Infrastructure.Repositories;
using InventoryStore.Tests.Fakes;
using Microsoft.Extensions.Logging.Abstractions;

namespace InventoryStore.Tests;

// Customer numbers, and consumables that are used for a client
public class ClientNumberTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();
    private int _screws, _kit;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        _screws = await _db.AddAsync(new ConsumableItem { Name = "Screws", SKU = "sc-1", Quantity = 100 });
        await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "K-7", Quantity = 1 });
        _kit = await _db.AddAsync(new KitItem { Name = "Case", SKU = "CASE" });
        await _db.Use<IKitService>(k => k.LinkComponentAsync(new LinkKitComponentDto(_kit, _screws, 10), 1, "alex"));
    }

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private Task<ClientDto> Add(string name, string? number) =>
        _db.Use<IClientService, ClientDto>(c => c.CreateAsync(new CreateClientDto(name, null, null, null, null, null, null, number)));

    private Task Change(ClientDto client, string? number) =>
        _db.Use<IClientService>(c => c.UpdateAsync(client.Id, new UpdateClientDto(client.FirstName, null, null, null, null, null, null, number)));

    private Task<ScanResultDto> Scan(string code) => _db.Use<IScanService, ScanResultDto>(s => s.FindAsync(code));

    private Task Consume(int quantity, int? client, string? job = null) =>
        _db.Use<ICheckoutService>(c => c.ConsumeAsync(new ConsumeItemDto(_screws, quantity, null, job, client), 1, "alex"));

    private async Task<string[]> Window(int client) => (await _db.Use<AppDbContext, IReadOnlyList<CheckoutRow>>(db =>
            new CheckoutListService(new CheckoutRepository(db), new InventoryRepository(db), new ClientRepository(db), new KitRepository(db),
                new StockMovementRepository(db), new FixedZoneClock("UTC"), TimeProvider.System)
                .GetAsync(new CheckoutFilter(CheckoutState.All, client, WithUsed: true))))
        .Select(r => $"{r.Quantity} {r.ItemName} {r.Standing} {r.KitName}".Trim()).ToArray();

    [Theory]
    [InlineData("K-100")]
    [InlineData(" k-100 ")]
    public async Task ANumber_BelongsToOneClientOnly(string number)
    {
        await Add("Müller", "K-100");
        var acme = await Add("Acme", null);

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => Add("Other", number));
        Assert.Contains("Müller", refused.Message);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Change(acme, number));
    }

    [Fact]
    public async Task UpperAndLowerCase_AreTheSameForEveryLetter()
    {
        await Add("Müller", "Ä-1");

        await Assert.ThrowsAsync<InvalidOperationException>(() => Add("Other", "ä-1"));
        Assert.Equal("Müller", (await Scan("ä-1")).Client?.DisplayName);
    }

    [Fact]
    public async Task AClient_KeepsOrLosesItsOwnNumber()
    {
        var client = await Add("Müller", "K-100");

        await Change(client, "k-100");
        Assert.Equal("k-100", (await Scan("K-100")).Client?.Number);
        await Change(client, " ");
        Assert.Null((await Scan("K-100")).Client);
        await Add("Acme", "K-100");
    }

    [Fact]
    public async Task ManyClients_HaveNoNumber()
    {
        await Add("Müller", null);
        await Add("Acme", "");

        Assert.Equal(2, await _db.Read(async db => db.Clients.Count(c => c.Number == null)));
    }

    [Fact]
    public async Task ACodeOfAnItemAndAClient_GivesBoth()
    {
        await Add("Müller", "k-7");

        var found = await Scan("K-7");
        Assert.Equal("Müller", found.Client?.DisplayName);
        Assert.Equal("Drill", Assert.Single(found.Items).Name);
    }

    [Theory]
    [InlineData("k-10", "Özdemir GmbH")]
    [InlineData("öz", "Özdemir GmbH")]
    [InlineData("özdemir g", "Özdemir GmbH")]
    [InlineData("555", "Acme")]
    public async Task TheSearch_FindsNameNumberAndPhone(string text, string expected)
    {
        await _db.Use<IClientService>(async c =>
        {
            await c.CreateAsync(new CreateClientDto("Özdemir", "GmbH", null, null, null, null, null, "K-100"));
            await c.CreateAsync(new CreateClientDto("Acme", null, "0555 1", null, null, null, null));
        });

        var found = await _db.Use<IClientService, IEnumerable<ClientDto>>(c => c.SearchAsync(text));
        Assert.Equal(expected, Assert.Single(found).DisplayName);
    }

    [Theory]
    [InlineData("Özgür", "Ärger", "özgür ärger")]
    [InlineData("Hans Peter", "Müller", "Hans Peter Müller")]
    [InlineData("Muster GmbH", null, "Muster GmbH")]
    public async Task AKnownName_GivesNoSecondClient(string firstName, string? lastName, string typed)
    {
        var known = await _db.Use<IClientService, ClientDto>(c =>
            c.CreateAsync(new CreateClientDto(firstName, lastName, null, null, null, null, null, "K-1")));

        Assert.Equal(known.Id, (await _db.Use<IClientService, ClientDto>(c => c.QuickCreateAsync(typed))).Id);
        var import = await _db.Use<AppDbContext, ClientImportResultDto>(db => Import(db, $"Name,Number\n{typed},K-2"));
        Assert.Equal((0, 1), (import.Imported, import.Skipped));
    }

    private static Task<ClientImportResultDto> Import(AppDbContext db, string csv)
    {
        var transaction = new StockTransaction(db, NullLogger<StockTransaction>.Instance);
        var numbers = new NumberTemplateService(new NumberTemplateRepository(db), new SettingsService(new AppSettingRepository(db)), transaction);
        return new ClientImportService(new ClientRepository(db), transaction, numbers).ImportAsync(new StringReader(csv));
    }

    [Fact]
    public async Task UsedItems_AppearInTheWindowOfTheirClientOnly()
    {
        var (mueller, acme) = (await Add("Müller", "K-100"), await Add("Acme", null));
        await Consume(3, mueller.Id);
        await Consume(5, null);

        Assert.Equal(["3 Screws Used"], await Window(mueller.Id));
        Assert.Empty(await Window(acme.Id));
        Assert.Contains("for 'Müller'", (await _db.Read(async db => db.ActivityLogs.OrderBy(l => l.Id).First(l => l.Action == "Consume"))).Details);
    }

    // The button can be pressed before the page has looked the number up
    [Fact]
    public async Task ANumberInTheNameField_StandsForItsClient()
    {
        var client = await Add("Müller", "K-100");
        var drill = await _db.Read(async db => db.InventoryItems.Single(i => i.Name == "Drill").Id);

        var record = await _db.Use<ICheckoutService, CheckoutRecordDto>(c => c.CheckOutAsync(new CheckOutItemDto(drill, "k-100", 1, null), 1, "alex"));
        await _db.Use<IKitService>(k => k.CheckOutKitAsync(new KitActionDto(_kit, 1, " K-100", null, null), 1, "alex"));

        Assert.Equal("Müller", record.CheckedOutBy);
        Assert.Equal(["1 Drill Checked out", "10 Screws Used Case"], (await Window(client.Id)).Order());
    }

    [Fact]
    public async Task ADeletedClient_CannotUseAnything()
    {
        await Assert.ThrowsAsync<KeyNotFoundException>(() => Consume(3, 99));

        Assert.Equal(100, (await _db.ItemAsync<ConsumableItem>(_screws)).Quantity);
    }

    [Fact]
    public async Task WhatComesBackUnusedWithAKit_IsNotCounted()
    {
        var client = await Add("Müller", "K-100");
        await _db.Use<IKitService>(k => k.CheckOutKitAsync(new KitActionDto(_kit, 2, "Müller", client.Id, null, false, "J-1"), 1, "alex"));
        Assert.Equal(["20 Screws Used Case"], await Window(client.Id));

        var checkout = await _db.Read(async db => db.KitCheckouts.Single().Id);
        await _db.Use<IKitService>(k => k.CheckInKitAsync(checkout, [new KitConsumableUsageDto(_screws, 4)], false, 1, "alex"));

        Assert.Equal(["4 Screws Used Case"], await Window(client.Id));
        Assert.All(await _db.Read(async db => db.StockMovements.ToList()), m => Assert.Equal((client.Id, "Müller"), (m.ClientId, m.UsedBy)));
    }

    // Everybody else has to wait while it runs, so it may not read or save once for each row
    [Fact]
    public async Task AnImport_SavesOnceForAllRows()
    {
        var rows = string.Join('\n', Enumerable.Range(1, 3000).Select(i => $"Client {i},N-{i}"));
        var saves = 0;
        var result = await _db.Use<AppDbContext, ClientImportResultDto>(async db =>
        {
            db.SavedChanges += (_, _) => saves++;
            return await Import(db, "Name,Number\n" + rows);
        });

        Assert.Equal((3000, 1), (result.Imported, saves));
        Assert.Equal("Client 2999", (await Scan("n-2999")).Client?.DisplayName);
    }
}
