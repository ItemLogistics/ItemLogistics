using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

public class LocationTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();

    public ValueTask InitializeAsync() => _db.InitializeAsync();
    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private Task<int> Item(string name, string? location, string? sku = null) =>
        _db.AddAsync(new ReusableItem { Name = name, Location = location, SKU = sku, Quantity = 1 });

    private Task Change(Func<ILocationService, Task> change) => _db.Use(change);
    private Task Change(Func<IInventoryService, Task> change) => _db.Use(change);
    private Task Create(string name) => Change((ILocationService l) => l.CreateAsync(name, 1, "alex"));
    private Task Rename(int id, string name, int? mergeInto = null) => Change((ILocationService l) => l.RenameAsync(id, name, mergeInto, 1, "alex"));

    private Task<int> Id(string name) => _db.Read(db => db.Locations.Where(l => l.Name == name).Select(l => l.Id).SingleAsync());
    private async Task<string?> PlaceOf(int item) => (await _db.ItemAsync<InventoryItem>(item)).Location;
    private Task<ScanResultDto> Scan(string code) => _db.Use<IScanService, ScanResultDto>(s => s.FindAsync(code));

    private async Task<string> List() => string.Join(", ",
        (await _db.Use<ILocationService, IReadOnlyList<LocationSummaryDto>>(l => l.GetAllAsync())).Select(l => $"{l.Name} {l.Count}"));

    private static async Task AssertRefused<T>(string message, Func<Task> action) where T : Exception =>
        Assert.Equal(message, (await Assert.ThrowsAsync<T>(action)).Message);

    [Fact]
    public async Task AnOlderDatabase_GetsEveryLocationInUse_AndASecondStartAddsNothing()
    {
        await _db.Read(db => db.Database.ExecuteSqlRawAsync("DROP TABLE Locations"));
        await Item("Drill", "Shelf B");
        await Item("Saw", "Shelf A");
        await Item("Tape", "Shelf A");
        await Item("Glue", "shelf a");
        await Item("Hammer", null);
        await Item("Nails", "");

        await _db.InitializeAsync();
        var first = await _db.Read(db => db.Locations.OrderBy(l => l.Id).Select(l => $"{l.Id} {l.Name}").ToListAsync());
        await _db.InitializeAsync();

        Assert.Equal(["1 Shelf A", "2 Shelf B", "3 shelf a"], first);
        Assert.Equal(first, await _db.Read(db => db.Locations.OrderBy(l => l.Id).Select(l => $"{l.Id} {l.Name}").ToListAsync()));
    }

    [Fact]
    public async Task AnEmptyLocation_CanBeCreatedRenamedAndDeleted()
    {
        await Create(" Shelf A ");
        Assert.Equal("Shelf A 0", await List());

        await Rename(await Id("Shelf A"), "Rack 1");
        Assert.Equal("Rack 1 0", await List());

        var id = await Id("Rack 1");
        await Change((ILocationService l) => l.DeleteAsync(id, 0, 1, "alex"));
        Assert.Equal("", await List());
    }

    [Theory]
    [InlineData("shelf ä", "Location 'Shelf Ä' already exists.")]
    [InlineData("  ", "Enter a name for the location.")]
    public async Task ANameInUseOrNoName_IsRefused(string name, string message)
    {
        await Create("Shelf Ä");

        await AssertRefused<InvalidOperationException>(message, () => Create(name));
    }

    [Fact]
    public async Task ALocationTypedOnAnItem_IsCreated_OrReusedInItsSpelling()
    {
        await Create("Regal Ä");

        var first  = await NewItem("regal ä");
        var second = await NewItem("Bin 12");

        Assert.Equal("Regal Ä", first.Location);
        Assert.Equal("Bin 12", second.Location);
        Assert.Equal("Bin 12 1, Regal Ä 1", await List());
    }

    private Task<InventoryItemDto> NewItem(string? location) => _db.Use<IInventoryService, InventoryItemDto>(s =>
        s.CreateItemAsync(new CreateInventoryItemDto("New", 1, null, location, null, 0, ItemType.Reusable, null, null, null), 1, "alex"));

    [Fact]
    public async Task WhenBothSpellingsExist_EachItemKeepsItsOwn()
    {
        var upper = await Item("Drill", "Shelf A");
        var lower = await Item("Saw", "shelf a");
        await _db.InitializeAsync();

        foreach (var (id, location) in new[] { (upper, "Shelf A"), (lower, "shelf a") })
            await Change((IInventoryService s) => s.UpdateItemAsync(id,
                new UpdateInventoryItemDto("Renamed", 1, null, location, null, 0, null, null, null), 1, "alex"));

        Assert.Equal(("Shelf A", "shelf a"), (await PlaceOf(upper), await PlaceOf(lower)));
        Assert.Equal("shelf a", (await NewItem("shelf a")).Location);
    }

    [Fact]
    public async Task AfterARename_TheItemsFollowAndTheOldLabelStillWorks()
    {
        var item = await Item("Drill", "Shelf A");
        await _db.InitializeAsync();
        var label = LocationLabel.Of(await Id("Shelf A"));

        await Rename(await Id("Shelf A"), "SHELF A");
        await Rename(await Id("SHELF A"), "Rack 1");

        Assert.Equal("Rack 1", await PlaceOf(item));
        var found = (await Scan(label.ToLowerInvariant())).Location!;
        Assert.Equal(("Rack 1", "Drill"), (found.Name, Assert.Single(found.Contents).Name));
    }

    [Fact]
    public async Task Merging_NeedsTheAgreementAndKeepsTheTarget()
    {
        var a = await Item("Drill", "Shelf A");
        var b = await Item("Saw", "Shelf B");
        await _db.InitializeAsync();
        var (target, gone) = (await Id("Shelf A"), await Id("Shelf B"));

        await AssertRefused<InvalidOperationException>("Location 'Shelf A' already exists.", () => Rename(gone, "shelf a"));
        Assert.Equal("Shelf B", await PlaceOf(b));

        await Rename(gone, "shelf a", target);

        Assert.Equal(("Shelf A", "Shelf A"), (await PlaceOf(a), await PlaceOf(b)));
        Assert.Equal("Shelf A 2", await List());
        Assert.True((await Scan(LocationLabel.Of(gone))).LocationGone);
        Assert.Equal(2, (await Scan(LocationLabel.Of(target))).Location!.Contents.Count);
    }

    [Fact]
    public async Task TheLabelOfADeletedLocation_NeverOpensANewOne()
    {
        await Create("Shelf A");
        var id = await Id("Shelf A");
        await Change((ILocationService l) => l.DeleteAsync(id, 0, 1, "alex"));
        await Create("Shelf B");

        var found = await Scan(LocationLabel.Of(id));

        Assert.True(found.LocationGone);
        Assert.Null(found.Location);
        await AssertRefused<KeyNotFoundException>("This location no longer exists.", () => Rename(id, "Shelf C"));
    }

    [Fact]
    public async Task Deleting_IsRefusedIfTheNumberOfItemsIsNotTheOneShown()
    {
        var item = await Item("Drill", "Shelf A");
        await _db.InitializeAsync();
        var id = await Id("Shelf A");

        await AssertRefused<InvalidOperationException>("Location 'Shelf A' was not removed. The number of its items has changed in the meantime.",
            () => Change((ILocationService l) => l.DeleteAsync(id, 0, 1, "alex")));
        Assert.Equal("Shelf A", await PlaceOf(item));

        await Change((ILocationService l) => l.DeleteAsync(id, 1, 1, "alex"));
        Assert.Null(await PlaceOf(item));
    }

    [Theory]
    [InlineData("Shelf A", "Shelf A", "Rack 1")]
    [InlineData("Shelf A", "Bin 12", "Bin 12")]
    [InlineData("Shelf A", null, null)]
    [InlineData(null, "Shelf A", "Shelf A")]
    public async Task AnEditFormOpenDuringARename_KeepsTheNewNameUnlessTheLocationWasChanged(string? opening, string? entered, string? expected)
    {
        var item = await Item("Drill", "Shelf A");
        await _db.InitializeAsync();
        await Rename(await Id("Shelf A"), "Rack 1");

        await Change((IInventoryService s) => s.UpdateItemAsync(item,
            new UpdateInventoryItemDto("Drill", 1, "New text", entered, null, 0, null, null, null, OpeningLocation: opening), 1, "alex"));

        Assert.Equal(expected, await PlaceOf(item));
    }

    [Fact]
    public async Task SpacesAroundALocation_AreRemovedAtTheStart()
    {
        var item = await Item("Drill", "Kiste 9 ");
        await Item("Saw", "Kiste 9");

        await _db.InitializeAsync();

        Assert.Equal("Kiste 9", await PlaceOf(item));
        Assert.Equal("Kiste 9 2", await List());
    }

    [Fact]
    public async Task AFailure_ChangesNeitherTheLocationNorTheItems()
    {
        var item = await Item("Drill", "Shelf A");
        await _db.InitializeAsync();
        var id = await Id("Shelf A");
        _db.Failure.On = true;

        await Assert.ThrowsAsync<IOException>(() => Rename(id, "Rack 1"));
        await Assert.ThrowsAsync<IOException>(() => Change((ILocationService l) => l.DeleteAsync(id, 1, 1, "alex")));
        await Assert.ThrowsAsync<IOException>(() => Create("Shelf B"));

        Assert.Equal("Shelf A", await PlaceOf(item));
        Assert.Equal("Shelf A 1", await List());
    }

    [Fact]
    public async Task Moving_ChangesOnlyThePlace()
    {
        var item = await Item("Drill", "Shelf A");
        await Create("Shelf B");
        var target = await Id("Shelf B");
        await _db.Use<ICheckoutService>(s => s.CheckOutAsync(new CheckOutItemDto(item, "Sam", 1, null), 1, "alex"));

        await Change((IInventoryService s) => s.MoveItemAsync(item, target, 1, "alex"));
        await Change((IInventoryService s) => s.MoveItemAsync(item, target, 1, "alex"));

        var moved = await _db.ItemAsync<ReusableItem>(item);
        Assert.Equal(("Shelf B", 1), (moved.Location, moved.CheckedOutCount));
        Assert.Equal(1, await _db.Read(db => db.ActivityLogs.CountAsync(l => l.Action == "LocationChanged")));
        await AssertRefused<KeyNotFoundException>("This location no longer exists.", () => Change((IInventoryService s) => s.MoveItemAsync(item, 99, 1, "alex")));
    }

    [Fact]
    public async Task AScan_FindsEveryItemWithTheSku_AndTheLocation()
    {
        await Create("Shelf A");
        var label = LocationLabel.Of(await Id("Shelf A"));
        await Item("Drill", null, "Ä-1");
        await Item("Saw", null, "ä-1");
        await Item("Odd", null, label);

        Assert.Equal(["Drill", "Saw"], (await Scan(" Ä-1 ")).Items.Select(i => i.Name));
        var both = await Scan(label);
        Assert.Equal(("Shelf A", "Odd"), (both.Location!.Name, Assert.Single(both.Items).Name));
        var nothing = await Scan("Ä");
        Assert.Equal((null, false, 0), (nothing.Location, nothing.LocationGone, nothing.Items.Count));
    }

    [Theory]
    [InlineData("LOC00012", 12)]
    [InlineData(" loc00012 ", 12)]
    [InlineData("LOC123456", 123456)]
    [InlineData("LOC99999999999999", 0)]
    [InlineData("LOC12", null)]
    [InlineData("LOC-00012", null)]
    [InlineData("XLOC00012", null)]
    public void OnlyARealLabel_IsReadAsALocation(string code, int? id) => Assert.Equal(id, LocationLabel.IdOf(code));

    [Theory]
    [InlineData(12, "LOC00012")]
    [InlineData(123456, "LOC123456")]
    public void TheLabel_IsMadeFromTheId(int id, string code) => Assert.Equal(code, LocationLabel.Of(id));
}
