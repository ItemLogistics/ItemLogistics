using System.Collections.Concurrent;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

// Collects the names of the messages a stock change queues for Node (#65 step 6), in place of the queue table.
public class RecordingMessages : IWebhookService, INtfyService
{
    public ConcurrentQueue<string> Queued { get; } = new();
    public bool Fails { get; set; }

    private Task Add(string name)
    {
        if (Fails) throw new Microsoft.Data.Sqlite.SqliteException("disk I/O error", 10);
        Queued.Enqueue(name);
        return Task.CompletedTask;
    }

    public Task DispatchAsync(string eventName, object payload) => Add(eventName);
    public Task NotifyCheckoutAsync(string itemName, string checkedOutBy, string? clientName, int quantity) => Add($"push.checkout:{quantity}");
    public Task NotifyCheckinAsync(string itemName, string checkedInBy, int quantity) => Add($"push.checkin:{quantity}");
    public Task NotifyBatchAsync(IReadOnlyList<ItemPush> pushes) => Add($"push.batch:{pushes.Count}");
    public Task NotifyLostAsync(string itemName, string checkedOutBy, int quantity) => Add($"push.lost:{quantity}");
    public Task NotifyLowStockAsync(int itemId, string itemName, int available, int minimum) => Add($"push.lowstock:{itemId}");
}
