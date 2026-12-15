using System.Collections.Concurrent;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

// Collects the names of everything that would leave the app.
public class RecordingMessages : IWebhookService, INtfyService
{
    public ConcurrentQueue<string> Sent { get; } = new();
    public bool Fails { get; set; }

    private Task Send(string name)
    {
        if (Fails) throw new HttpRequestException("no connection");
        Sent.Enqueue(name);
        return Task.CompletedTask;
    }

    public Task DispatchAsync(string eventName, object payload) => Send(eventName);
    public Task NotifyCheckoutAsync(string itemName, string checkedOutBy, string? clientName) => Send("push.checkout");
    public Task NotifyCheckinAsync(string itemName, string checkedInBy) => Send("push.checkin");
    public Task NotifyBatchAsync(IReadOnlyList<ItemPush> pushes) => Send($"push.batch:{pushes.Count}");
    public Task NotifyLostAsync(string itemName, string checkedOutBy) => Send("push.lost");
    public Task NotifyLowStockAsync(string itemName, int available, int minimum) => Send("push.lowstock");
    public Task NotifyLoginAsync(string username) => Send("push.login");
    public Task<(bool ok, int statusCode)> SendTestAsync() => throw new NotSupportedException();
    public Task<(bool ok, int status, string? error)> SendTestAsync(int endpointId) => throw new NotSupportedException();
}
