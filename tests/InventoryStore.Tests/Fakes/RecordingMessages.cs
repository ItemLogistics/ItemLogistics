using System.Collections.Concurrent;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

// Collects the names of the messages a stock change queues for Node (#65 step 6), in place of the queue table.
public class RecordingMessages : IWebhookService
{
    public ConcurrentQueue<string> Queued { get; } = new();
    public bool Fails { get; set; }

    public Task DispatchAsync(string eventName, object payload)
    {
        if (Fails) throw new Microsoft.Data.Sqlite.SqliteException("disk I/O error", 10);
        Queued.Enqueue(eventName);
        return Task.CompletedTask;
    }
}
