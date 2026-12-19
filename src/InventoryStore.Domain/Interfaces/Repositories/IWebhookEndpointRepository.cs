using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IWebhookEndpointRepository
{
    Task<IEnumerable<WebhookEndpoint>> GetAllAsync();
    Task<WebhookEndpoint> CreateAsync(WebhookEndpoint endpoint);
    Task DeleteAsync(int id);
}
