using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class ItemQuantityEditTests
{
    private readonly FakeInventoryRepository _inventory = new();

    private InventoryService Service() => new(_inventory, new SilentActivityLogRepository(), new FakeCategoryRepository(), null!, null!,
        new FakeKitRepository(), null!, null!, new SilentWebhookService(), new FakeStockTransaction(), null!);

    private Task Save(InventoryItem item, int quantity, int? opening)
    {
        item.Id = 1;
        _inventory.Items.Clear();
        _inventory.Items.Add(item);
        return Service().UpdateItemAsync(1, new UpdateInventoryItemDto("Renamed", quantity, null, null, null, 0, null, null, null,
            OpeningQuantity: opening), 1, "alex");
    }

    [Theory]
    [InlineData(10, 10, 7)]   // not edited: the stock changed in the meantime and stays
    [InlineData(12, 7, 12)]   // edited, and nothing changed in the meantime
    [InlineData(12, null, 12)] // a caller that does not know the opening quantity
    public async Task TheQuantity_IsOnlyWrittenWhenItWasEdited(int quantity, int? opening, int expected)
    {
        var item = new ConsumableItem { Name = "Screws", Quantity = 7 };

        await Save(item, quantity, opening);

        Assert.Equal(expected, item.Quantity);
        Assert.Equal("Renamed", item.Name);
    }

    [Fact]
    public async Task AnEditedQuantity_IsRefusedWhenTheStockChangedInTheMeantime()
    {
        var item = new ConsumableItem { Name = "Screws", Quantity = 7 };

        var refusal = await Assert.ThrowsAsync<StockChangedException>(() => Save(item, quantity: 15, opening: 10));

        Assert.Equal(7, refusal.Current);
        Assert.Contains("changed to 7", refusal.Message);
        Assert.Equal((7, "Screws"), (item.Quantity, item.Name));
    }

    private static ReusableItem Drill(int quantity) =>
        new() { Name = "Drill", Quantity = quantity, CheckedOutCount = 2, LostCount = 1, OutForMaintenanceCount = 3 };

    [Fact]
    public async Task TheQuantity_CannotBeLoweredBelowWhatIsAway()
    {
        var drill = Drill(8);

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() => Save(drill, 5, 8));

        Assert.Equal("Cannot set Quantity to 5: 2 checked out, 1 lost, 3 in maintenance.", refusal.Message);
        Assert.Equal(8, drill.Quantity);
        await Save(Drill(8), 6, 8);
    }

    [Theory]
    [InlineData(4, 4)]
    [InlineData(5, 4)]
    public async Task AnItemThatIsAlreadyBelow_CanBeRenamedAndRaised(int quantity, int opening)
    {
        var drill = Drill(4);

        await Save(drill, quantity, opening);

        Assert.Equal((quantity, "Renamed"), (drill.Quantity, drill.Name));
    }

    [Fact]
    public async Task StockCannotBecomeNegative() =>
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(new ConsumableItem { Name = "Screws", Quantity = 7 }, -1, 7));

    [Fact]
    public async Task AnItemInMaintenance_CannotBecomeAConsumable()
    {
        _inventory.Items.Add(new ReusableItem { Id = 1, Name = "Drill", Quantity = 4, OutForMaintenanceCount = 1 });

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() => Service().ConvertItemTypeAsync(1, 1, "alex"));

        Assert.Equal("Cannot convert: 1 unit is in maintenance.", refusal.Message);
    }
}
