using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class JobNumberRecordingTests
{
    private const int DrillId = 101;
    private const int ScrewsId = 102;
    private const int KitId = 103;

    private readonly FakeInventoryRepository _inventory = new();
    private readonly RecordingCheckoutRepository _checkouts = new();
    private readonly RecordingStockMovementRepository _movements = new();
    private readonly FakeKitRepository _kits = new();
    private readonly SilentActivityLogRepository _activity = new();
    private readonly ReusableItem _drill = new() { Id = DrillId, Name = "Drill", Quantity = 3 };
    private readonly ConsumableItem _screws = new() { Id = ScrewsId, Name = "Screws", Quantity = 100 };

    public JobNumberRecordingTests()
    {
        var kit = new KitItem { Id = KitId, Name = "Install kit" };
        kit.Components.Add(new KitComponent { ComponentItemId = DrillId, ComponentItem = _drill, Quantity = 1 });
        kit.Components.Add(new KitComponent { ComponentItemId = ScrewsId, ComponentItem = _screws, Quantity = 10 });
        _inventory.Items.AddRange([_drill, _screws, kit]);
    }

    private KitService Kits() => new(_inventory, _kits, _checkouts, _activity, _movements,
        new SilentNtfyService(), new SilentWebhookService(), new FakeStockTransaction(), new FakeClientRepository());

    [Fact]
    public async Task CheckingOutAKit_PutsTheJobNumberOnEveryMember()
    {
        await Kits().CheckOutKitAsync(new KitActionDto(KitId, 1, "Sam", JobNumber: "J-9"), 1, "alex");

        Assert.Equal("J-9", _kits.Checkout!.JobNumber);
        Assert.Equal("J-9", Assert.Single(_checkouts.Records).JobNumber);
        Assert.Equal("J-9", Assert.Single(_movements.Movements).JobNumber);
    }

    [Fact]
    public async Task UnusedKitStock_IsReturnedAgainstTheSameJob()
    {
        await Kits().CheckOutKitAsync(new KitActionDto(KitId, 1, "Sam", JobNumber: "J-9"), 1, "alex");
        await Kits().CheckInKitAsync(_kits.Checkout!.Id, null, true, 1, "alex");

        await Kits().ReconcileKitAsync(_kits.Checkout!.Id, [new KitConsumableUsageDto(ScrewsId, 6)], 1, "alex");

        Assert.Equal("J-9", _movements.Movements.Single(m => m.ChangeType == "Restock").JobNumber);
    }
}
