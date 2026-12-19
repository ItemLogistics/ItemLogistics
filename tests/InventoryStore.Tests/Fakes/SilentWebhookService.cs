using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

public class SilentWebhookService : IWebhookService
{
    public Task DispatchAsync(string eventName, object payload) => Task.CompletedTask;
}
