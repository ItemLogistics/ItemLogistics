using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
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
            var db = services.GetRequiredService<AppDbContext>();
            var record = db.CheckoutRecords.Add(new() { InventoryItemId = item, CheckedOutBy = who, Quantity = quantity }).Entity;
            await db.SaveChangesAsync();
            drill.CheckedOutCount += quantity;
            await services.Save(drill, "CheckOut");
            services.GetRequiredService<IStockTransaction>().AfterCommit(() => services.GetRequiredService<IWebhookService>().DispatchAsync("item.booked", new { item = drill.Name, by = who, quantity }));
            services.GetRequiredService<IStockTransaction>().AfterCommit(() => services.GetRequiredService<IWebhookService>().DispatchAsync("item.checkout", new { item }));
            return record.Id;
        });

    public static Task CheckIn(this IServiceProvider services, int recordId) => services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
    {
        var record = (await services.GetRequiredService<AppDbContext>().CheckoutRecords.FindAsync(recordId))!;
        if (record.IsCheckedIn) throw new InvalidOperationException("already checked in");
        record.CheckedInAt = DateTime.UtcNow;
        var drill = await services.Item<ReusableItem>(record.InventoryItemId);
        drill.CheckedOutCount -= record.Quantity;
        await services.Save(drill, "CheckIn");
    });

    public static Task Consume(this IServiceProvider services, int item, int quantity = 1) =>
        services.GetRequiredService<IStockTransaction>().RunAsync(async () =>
        {
            var screws = await services.Item<ConsumableItem>(item);
            screws.Quantity -= quantity;
            services.GetRequiredService<AppDbContext>().StockMovements.Add(new()
                { InventoryItemId = item, ChangeType = "Consume", Quantity = quantity, Username = "alex", Timestamp = DateTime.UtcNow });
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
