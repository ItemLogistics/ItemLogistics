using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class LocationRequiredTests
{
    private const int ToolsId = 1;
    private const int PartsId = 2;
    private const string ToolsMessage = "Location is required for items in category 'Tools'.";
    private const string ItemMessage = "Location is required for this item.";

    private readonly FakeInventoryRepository _inventory = new();
    private readonly FakeCategoryRepository _categories = new();
    private readonly SilentActivityLogRepository _activity = new();
    private readonly Category _tools = new() { Id = ToolsId, Name = "Tools", LocationRequired = true };
    private readonly Category _parts = new() { Id = PartsId, Name = "Parts" };
    private readonly FakeLocationRepository _places = new();
    private readonly LocationService _locations;
    private readonly InventoryService _service;

    public LocationRequiredTests()
    {
        _categories.Categories.AddRange([_tools, _parts]);
        _locations = new LocationService(_places, _inventory, _activity, new FakeStockTransaction());
        // The tags are only used for tags, which these tests never have.
        _service = new InventoryService(_inventory, _activity, _categories, null!, _locations, new FakeStockTransaction());
    }

    private async Task DeleteLocation(string name)
    {
        await _locations.FindOrCreateAsync(name);
        await _locations.DeleteAsync(_places.Locations.Single(l => l.Name == name).Id, _inventory.Items.Count(i => i.Location == name), 1, "alex");
    }

    private T Existing<T>(T item, string? location = null, Category? category = null, bool locationRequired = false) where T : InventoryItem
    {
        item.Id = _inventory.Items.Count + 1;
        if (item.Name == "") item.Name = $"Item {item.Id}";
        item.Location = location;
        item.Category = category;
        item.CategoryId = category?.Id;
        item.LocationRequired = locationRequired;
        _inventory.Items.Add(item);
        return item;
    }

    private static async Task AssertRefused(string message, Func<Task> action) =>
        Assert.Equal(message, (await Assert.ThrowsAsync<InvalidOperationException>(action)).Message);

    [Fact]
    public async Task Kits_NeverNeedALocation()
    {
        Existing(new KitItem(), category: _tools);
        var kit = Existing(new KitItem(), "Shelf A", _tools, locationRequired: true);

        await DeleteLocation("Shelf A");

        Assert.Null(kit.Location);
        Assert.Equal(0, await _service.CountItemsWithoutLocationAsync(ToolsId));
    }

    [Fact]
    public async Task AnUpdateThatDoesNotSendTheCategoryBox_KeepsIt()
    {
        var service = new CategoryService(_categories);

        await service.UpdateAsync(ToolsId, new UpdateCategoryDto("Hand tools", null));
        Assert.True(_tools.LocationRequired);

        await service.UpdateAsync(ToolsId, new UpdateCategoryDto("Hand tools", null, false));
        Assert.False(_tools.LocationRequired);
    }

    [Fact]
    public async Task MovingAnItemIntoTheCategory_NeedsALocation()
    {
        var without = Existing(new ReusableItem(), category: _parts);
        var with = Existing(new ReusableItem(), "Shelf A", _parts);

        await AssertRefused(ToolsMessage, () => _service.SetItemCategoryAsync(without.Id, ToolsId, 1, "alex"));
        await _service.SetItemCategoryAsync(with.Id, ToolsId, 1, "alex");

        Assert.Equal(PartsId, without.CategoryId);
        Assert.Equal(ToolsId, with.CategoryId);
    }

    [Fact]
    public async Task AnItemWithoutALocation_CanLeaveTheCategory()
    {
        var item = Existing(new ReusableItem(), category: _tools);

        await _service.SetItemCategoryAsync(item.Id, null, 1, "alex");

        Assert.Null(item.CategoryId);
    }

    [Fact]
    public async Task RemovingTheLocationOfOneItem_IsRefused_WhenItNeedsOne()
    {
        var item = Existing(new ReusableItem(), "Shelf A", _tools);

        await AssertRefused(ToolsMessage, () => _service.SetItemLocationAsync(item.Id, " ", 1, "alex"));
        Assert.Equal("Shelf A", item.Location);

        await _service.SetItemLocationAsync(item.Id, "Shelf B", 1, "alex");
        Assert.Equal("Shelf B", item.Location);

        var own = Existing(new ReusableItem(), "Shelf A", locationRequired: true);
        await AssertRefused(ItemMessage, () => _service.SetItemLocationAsync(own.Id, null, 1, "alex"));
    }

    [Fact]
    public async Task DeletingALocation_IsRefusedAndNamesTheItemsThatNeedIt()
    {
        Existing(new ReusableItem { Name = "Drill" }, "Shelf A", _tools);
        Existing(new ConsumableItem { Name = "Screws" }, "Shelf A", locationRequired: true);
        var free = Existing(new ConsumableItem { Name = "Tape" }, "Shelf A", _parts);
        Existing(new ReusableItem { Name = "Saw" }, "Shelf B", _tools);

        await AssertRefused("Location 'Shelf A' was not removed. These items need one: 'Drill', 'Screws'.",
            () => DeleteLocation("Shelf A"));

        Assert.Equal("Shelf A", free.Location);
        Assert.Empty(_activity.Logs);
    }

    [Fact]
    public async Task DeletingALocation_NamesFiveItemsAndCountsTheRest()
    {
        for (var i = 0; i < 7; i++) Existing(new ReusableItem(), "Shelf A", _tools);

        await AssertRefused(
            "Location 'Shelf A' was not removed. These items need one: 'Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5' and 2 more.",
            () => DeleteLocation("Shelf A"));
    }

    [Fact]
    public async Task DeletingALocation_Works_WhenNoItemNeedsIt()
    {
        var item = Existing(new ReusableItem(), "Shelf A", _parts);

        await DeleteLocation("Shelf A");

        Assert.Null(item.Location);
    }

    [Fact]
    public async Task CountingItemsWithoutALocation_LooksAtOneCategory()
    {
        Existing(new ReusableItem(), category: _tools);
        Existing(new ConsumableItem(), "", _tools);
        Existing(new ReusableItem(), "Shelf A", _tools);
        Existing(new ReusableItem(), category: _parts);

        Assert.Equal(2, await _service.CountItemsWithoutLocationAsync(ToolsId));
    }
}
