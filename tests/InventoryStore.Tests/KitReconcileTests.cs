using System.Globalization;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

// Counting what a kit used returns the rest to stock, so it may only happen once, and only for a kit that came back.
public class KitReconcileTests
{
    private const int TapeId = 201;
    private const int KitId = 202;

    private readonly FakeInventoryRepository _inventory = new();
    private readonly FakeKitRepository _kits = new();
    private readonly RecordingStockMovementRepository _movements = new();
    private readonly SilentActivityLogRepository _activity = new();
    private readonly ConsumableItem _tape = new() { Id = TapeId, Name = "Tape", Quantity = 20 };

    public KitReconcileTests() =>
        _inventory.Items.AddRange([_tape, new KitItem { Id = KitId, Name = "Site kit" }]);

    private KitService Kits() => new(_inventory, _kits, new RecordingCheckoutRepository(), _activity, _movements,
        new SilentNtfyService(), new SilentWebhookService(), new FakeStockTransaction(), new FakeClientRepository());

    // A checkout of the kit that drew two rolls of tape from stock.
    private KitCheckout Checkout(DateTime? checkedInAt = null, bool lost = false, DateTime? reconciledAt = null)
    {
        var checkout = new KitCheckout
        {
            Id = 1, KitItemId = KitId, CheckedOutBy = "Bob", CheckedInAt = checkedInAt, IsLost = lost,
            ReconciledAt = reconciledAt, NeedsReconciliation = checkedInAt.HasValue && reconciledAt is null && !lost
        };
        checkout.ConsumableAllocations.Add(new KitConsumableAllocation
        {
            KitCheckoutId = 1, ConsumableItemId = TapeId, AllocatedQuantity = 2, UsedQuantity = 2
        });
        _kits.Checkout = checkout;
        return checkout;
    }

    private Task ReconcileNoneUsed() => Kits().ReconcileKitAsync(1, [new KitConsumableUsageDto(TapeId, 0)], 1, "alex");

    private async Task AssertRefused(string message, KitCheckout checkout)
    {
        var reconciledBefore = checkout.ReconciledAt;
        var error = await Assert.ThrowsAsync<InvalidOperationException>(ReconcileNoneUsed);

        Assert.Equal(message, error.Message);
        Assert.Equal(20, _tape.Quantity);
        Assert.Empty(_movements.Movements);
        Assert.Empty(_activity.Logs);
        Assert.Equal(reconciledBefore, checkout.ReconciledAt);
        Assert.Equal(2, checkout.ConsumableAllocations.Single().UsedQuantity);
    }

    [Fact]
    public async Task AKitThatIsStillOut_IsRefused() =>
        await AssertRefused("This kit is not checked in yet. Check it in before reconciling.", Checkout());

    [Fact]
    public async Task ALostKit_IsRefused_AndKeepsItsConsumables() =>
        await AssertRefused("This kit was marked lost and cannot be reconciled.",
            Checkout(checkedInAt: DateTime.UtcNow, lost: true));

    [Fact]
    public async Task AKitReconciledBefore_IsRefused() =>
        await AssertRefused("This kit is already reconciled.",
            Checkout(checkedInAt: DateTime.UtcNow, reconciledAt: new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)));

    [Fact]
    public async Task AKitThatCameBack_ReturnsWhatWasNotUsed()
    {
        var checkout = Checkout(checkedInAt: DateTime.UtcNow);

        await ReconcileNoneUsed();

        Assert.Equal(22, _tape.Quantity);
        Assert.Equal("Restock", Assert.Single(_movements.Movements).ChangeType);
        Assert.Equal("KitReconcile", Assert.Single(_activity.Logs).Action);
        Assert.NotNull(checkout.ReconciledAt);
        Assert.False(checkout.NeedsReconciliation);
    }

    [Fact]
    public async Task ASecondReconcile_IsRefused_AfterTheFirst()
    {
        Checkout(checkedInAt: DateTime.UtcNow);
        await ReconcileNoneUsed();

        var error = await Assert.ThrowsAsync<InvalidOperationException>(ReconcileNoneUsed);

        Assert.Equal("This kit is already reconciled.", error.Message);
        Assert.Equal(22, _tape.Quantity);
        Assert.Single(_activity.Logs);
    }

    [Fact]
    public async Task TheRefusals_AreTranslated()
    {
        Checkout();
        var before = CultureInfo.CurrentUICulture;
        CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("de");
        try
        {
            var error = await Assert.ThrowsAsync<InvalidOperationException>(ReconcileNoneUsed);
            Assert.Equal("Dieses Kit ist noch nicht zurückgegeben. Vor dem Abgleichen muss es zurückgegeben werden.", error.Message);
        }
        finally { CultureInfo.CurrentUICulture = before; }
    }
}
