using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// A message is a row of Node's queue, written in the transaction of its stock change (#65 step 6, QueuedMessages).
public class QueuedMessagesTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new(queue: true);
    public ValueTask InitializeAsync() => _db.InitializeAsync();
    public ValueTask DisposeAsync() => _db.DisposeAsync();

    [Theory]
    [InlineData("checkout", 2, """notice checkout {"item":"Drill","by":"Sam","client":null,"quantity":2}|event item.checkout {"item":{"id":1,"name":"Drill","sku":null,"quantity":5},"actor":"alex","checkedOutBy":"Sam","quantity":2}""")]
    [InlineData("list", 3, """event item.checkout {"item":{"id":1,"name":"Drill","sku":null,"quantity":5},"actor":"alex","checkedOutBy":"Sam","quantity":2}|event item.checkout {"item":{"id":2,"name":"Saw","sku":null,"quantity":5},"actor":"alex","checkedOutBy":"Sam","quantity":1}|notice batch {"pushes":[{"out":true,"item":"Drill","who":"Sam","quantity":2},{"out":true,"item":"Saw","who":"Sam","quantity":1}]}""")]
    [InlineData("event refused", 0, null)]   // refused only once the notice is in the table: both go with the change
    [InlineData("no table", 0, null)]   // the first row cannot be written: the change fails
    public async Task EveryMessageIsQueuedWithItsChange_OrNotAtAll(string change, int booked, string? rows)
    {
        var (drill, saw) = (await _db.AddAsync(new ReusableItem { Name = "Drill", Quantity = 5 }), await _db.AddAsync(new ReusableItem { Name = "Saw", Quantity = 5 }));
        if (rows is null) await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlRawAsync(change == "no table" ? "ALTER TABLE Notifications RENAME TO Gone"
            : "CREATE TRIGGER Refuse BEFORE INSERT ON Notifications WHEN NEW.Name = 'item.checkout' AND EXISTS (SELECT 1 FROM Notifications WHERE Name = 'checkout') BEGIN SELECT RAISE(ABORT, 'refused'); END"));
        var work = change == "list" ? _db.Use<IMoveService>(s => s.MoveAsync(new ScanMoveDto("l-1", [new(drill, 2), new(saw, 1)], null, "Sam", null, null), 1, "alex"))
            : _db.Use<ICheckoutService>(s => s.CheckOutAsync(new CheckOutItemDto(drill, "Sam", 2, null), 1, "alex"));
        if (booked == 0) Assert.Contains(change == "no table" ? "no such table" : "refused", (await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => work)).Message); else await work;
        if (change == "no table") await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlRawAsync("ALTER TABLE Gone RENAME TO Notifications"));
        Assert.Equal(booked, (await _db.ItemAsync<ReusableItem>(drill)).CheckedOutCount + (await _db.ItemAsync<ReusableItem>(saw)).CheckedOutCount);
        Assert.Equal(rows ?? "", string.Join('|', await _db.Read(db => db.Database.SqlQueryRaw<string>(
            "SELECT Kind || ' ' || Name || ' ' || Payload AS Value FROM Notifications ORDER BY Id").ToListAsync())));
    }
}
