namespace InventoryStore.Application.Interfaces.Services;

public interface IWebhookService
{
    Task DispatchAsync(string eventName, object payload);
}
