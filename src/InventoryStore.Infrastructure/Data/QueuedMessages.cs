using System.Text.Json;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Data;

// Push notices and webhook events go into Node's outbox (#65 step 6, server/src/notify/). Within a stock change this
// runs in its transaction, before the commit: a message exists if and only if the change is saved. Node decides when
// sending what is switched on and where it goes; a webhook's "data" is sent as written here.
public sealed class QueuedMessages(AppDbContext db) : INtfyService, IWebhookService
{
    private Task Add(string kind, string name, object payload) => db.Database.ExecuteSqlAsync(
        $"INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES ({kind}, {name}, {JsonSerializer.Serialize(payload)}, 'dotnet', {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()})");

    public Task DispatchAsync(string eventName, object payload) => Add("event", eventName, payload);
    public Task NotifyCheckoutAsync(string itemName, string checkedOutBy, string? clientName, int quantity) =>
        Add("notice", "checkout", new { item = itemName, by = checkedOutBy, client = clientName, quantity });
    public Task NotifyCheckinAsync(string itemName, string checkedInBy, int quantity) => Add("notice", "checkin", new { item = itemName, by = checkedInBy, quantity });
    public Task NotifyBatchAsync(IReadOnlyList<ItemPush> pushes) => Add("notice", "batch", new { pushes = pushes.Select(p =>
        new { @out = p.Kind == PushKind.CheckOut, item = p.ItemName, who = p.Who, quantity = p.Quantity }) });
    public Task NotifyLostAsync(string itemName, string checkedOutBy, int quantity) => Add("notice", "lost", new { item = itemName, by = checkedOutBy, quantity });
    public Task NotifyLowStockAsync(int itemId, string itemName, int available, int minimum) =>
        Add("notice", "lowstock", new { itemId, item = itemName, available, minimum });
}
