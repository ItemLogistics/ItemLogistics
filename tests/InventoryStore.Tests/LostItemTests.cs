using InventoryStore.Application.DTOs;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

// Marking as lost also closes the record, so a lost item must not be reported as returned.
public class LostItemTests
{
    private readonly RecordingCheckoutRepository _records = new();
    private readonly FakeKitRepository _kits = new();

    private CheckoutService Checkouts() => new(null!, _records, new SilentActivityLogRepository(),
        new RecordingStockMovementRepository(), _kits, null!, new SilentNtfyService(), new SilentWebhookService(), new FakeStockTransaction(), new FakeClientRepository());

    private KitService Kits() => new(null!, _kits, _records, new SilentActivityLogRepository(),
        new RecordingStockMovementRepository(), new SilentNtfyService(), new SilentWebhookService(), new FakeStockTransaction(), new FakeClientRepository());

    private static async Task<string> RefusalOf(Func<Task> action) =>
        (await Assert.ThrowsAsync<InvalidOperationException>(action)).Message;

    [Fact]
    public async Task ALostItem_IsReportedAsLost()
    {
        _records.Records.Add(new CheckoutRecord { Id = 1, IsLost = true, CheckedInAt = DateTime.UtcNow });

        Assert.Equal("This item was marked lost and cannot be checked in.",
            await RefusalOf(() => Checkouts().CheckInAsync(new CheckInItemDto(1, null), 1, "alex")));
        Assert.Equal("This item is already marked lost.",
            await RefusalOf(() => Checkouts().MarkLostAsync(new MarkLostDto(1, null), 1, "alex")));
    }

    [Fact]
    public async Task ALostKit_IsReportedAsLost()
    {
        await _kits.CreateCheckoutAsync(new KitCheckout { Id = 1, IsLost = true, CheckedInAt = DateTime.UtcNow });

        Assert.Equal("This kit was marked lost and cannot be checked in.",
            await RefusalOf(() => Kits().CheckInKitAsync(1, null, false, 1, "alex")));
        Assert.Equal("This kit is already marked lost.",
            await RefusalOf(() => Kits().MarkKitLostAsync(1, 1, "alex")));
    }
}
