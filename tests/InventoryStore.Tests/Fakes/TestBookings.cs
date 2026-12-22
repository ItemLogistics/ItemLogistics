using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests.Fakes;

// Bookings of one item as a .NET stock change makes them: read, check, write, messages, all in StockTransaction.RunAsync. The
// app's own are Node's (server/src/stock, #65 step 10); the tests of StockTransaction and of a restore need some beside theirs.
public static class TestBookings
{
    public static Task<int> CheckOut(this IServiceProvider services, int item, int quantity = 1, string who = "Sam") =>
        services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
        {
            var drill = await services.Item<ReusableItem>(item);
            if (quantity < 1 || drill.AvailableQuantity < quantity) throw new InvalidOperationException("not enough");
            var record = await services.GetRequiredService<ICheckoutRepository>().CreateAsync(new() { InventoryItemId = item, CheckedOutBy = who, Quantity = quantity });
            drill.CheckedOutCount += quantity;
            await services.Save(drill, "CheckOut");
            services.GetRequiredService<IStockTransaction>().AfterCommit(() => services.GetRequiredService<INtfyService>().NotifyCheckoutAsync(drill.Name, who, null, quantity));
            services.GetRequiredService<IStockTransaction>().AfterCommit(() => services.GetRequiredService<IWebhookService>().DispatchAsync("item.checkout", new { item }));
            return record.Id;
        });

    public static Task CheckIn(this IServiceProvider services, int recordId) => services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
    {
        var records = services.GetRequiredService<ICheckoutRepository>();
        var record = (await records.GetByIdAsync(recordId))!;
        if (record.IsCheckedIn) throw new InvalidOperationException("already checked in");
        record.CheckedInAt = DateTime.UtcNow;
        await records.UpdateAsync(record);
        var drill = await services.Item<ReusableItem>(record.InventoryItemId);
        drill.CheckedOutCount -= record.Quantity;
        await services.Save(drill, "CheckIn");
    });

    public static Task Consume(this IServiceProvider services, int item, int quantity = 1, int? client = null, string? job = null) =>
        services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
        {
            var screws = await services.Item<ConsumableItem>(item);
            screws.Quantity -= quantity;
            await services.GetRequiredService<IStockMovementRepository>().AddAsync(new()
                { InventoryItemId = item, ChangeType = "Consume", Quantity = quantity, Username = "alex", ClientId = client, JobNumber = job, Timestamp = DateTime.UtcNow });
            await services.Save(screws, "Consume");
        });

    private static async Task<T> Item<T>(this IServiceProvider services, int id) where T : InventoryItem =>
        (T)(await services.GetRequiredService<IInventoryRepository>().GetByIdAsync(id))!;

    // The log comes last, as in the app's own changes
    private static async Task Save(this IServiceProvider services, InventoryItem item, string action)
    {
        await services.GetRequiredService<IInventoryRepository>().UpdateAsync(item);
        await services.GetRequiredService<IActivityLogRepository>().CreateAsync(new() { Username = "alex", Action = action });
    }
}
