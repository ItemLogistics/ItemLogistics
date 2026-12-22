using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface ICheckoutRepository
{
    Task<IEnumerable<CheckoutRecord>> GetActiveByItemAsync(int inventoryItemId);
    Task<IEnumerable<CheckoutRecord>> GetLostByItemAsync(int inventoryItemId);
    Task DeleteByInventoryItemIdAsync(int inventoryItemId);
}
