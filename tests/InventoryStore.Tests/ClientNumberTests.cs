using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Infrastructure.Repositories;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// The client of a customer number, and consumables that are used for a client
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

    private async Task<Client> Add(string name, string? number)
    {
        var client = new Client { FirstName = name, Number = number };
        await _db.Use<AppDbContext>(async db => { db.Clients.Add(client); await db.SaveChangesAsync(); });
        return client;
    }

    private Task<Client?> Owner(string number) => _db.Use<IClientRepository, Client?>(c => c.GetByNumberAsync(number));

    // The window of a client is Node's (server/src/modules/clients/history.ts); here the rows it is made of
    private Task<string[]> Movements(int client) => _db.Read(db => db.StockMovements.Where(m => m.ClientId == client).OrderBy(m => m.Id)
        .Select(m => m.ChangeType + " " + m.Quantity + (m.InventoryItemId == _screws ? " Screws" : "") + (m.KitCheckoutId == null ? "" : " Case")).ToArrayAsync());

    [Fact]
    public async Task UpperAndLowerCase_AreTheSameForEveryLetter()
    {
        await Add("Müller", "Ä-1");

        Assert.Equal("Müller", (await Owner(" ä-1 "))?.DisplayName);
        Assert.Null(await Owner("ä-10"));
    }

    // The button can be pressed before the page has looked the number up
    [Fact]
    public async Task ANumberInTheNameField_StandsForItsClient()
    {
        var client = await Add("Müller", "K-100");
        await _db.Use<IKitService>(k => k.CheckOutKitAsync(new KitActionDto(_kit, 1, " K-100", null, null), 1, "alex"));

        Assert.Equal(["Consume 10 Screws Case"], await Movements(client.Id));
    }

    [Fact]
    public async Task WhatComesBackUnusedWithAKit_IsBookedForTheClientToo()
    {
        var client = await Add("Müller", "K-100");
        await _db.Use<IKitService>(k => k.CheckOutKitAsync(new KitActionDto(_kit, 2, "Müller", client.Id, null, false, "J-1"), 1, "alex"));
        Assert.Equal(["Consume 20 Screws Case"], await Movements(client.Id));

        var checkout = await _db.Read(async db => db.KitCheckouts.Single().Id);
        await _db.Use<IKitService>(k => k.CheckInKitAsync(checkout, [new KitConsumableUsageDto(_screws, 4)], false, 1, "alex"));

        Assert.Equal(["Consume 20 Screws Case", "Restock 16 Screws Case"], await Movements(client.Id));
        Assert.All(await _db.Read(async db => db.StockMovements.ToList()), m => Assert.Equal((client.Id, "Müller"), (m.ClientId, m.UsedBy)));
    }
}
