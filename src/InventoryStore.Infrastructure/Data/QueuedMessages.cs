using System.Text.Json;
using InventoryStore.Application.Interfaces.Services;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Data;

// Webhook events go into Node's outbox (#65 step 6, server/src/notify/). Within a stock change this runs in its transaction,
// before the commit: a message exists if and only if the change is saved. Node decides when sending what is switched on
// and where it goes; a webhook's "data" is sent as written here.
public sealed class QueuedMessages(AppDbContext db) : IWebhookService
{
    public Task DispatchAsync(string eventName, object payload) => db.Database.ExecuteSqlAsync(
        $"INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES ('event', {eventName}, {JsonSerializer.Serialize(payload)}, 'dotnet', {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()})");
}
