using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IStockMovementRepository
{
    Task AddAsync(StockMovement movement);
    Task<IEnumerable<StockMovement>> GetWithJobNumberAsync();
    Task<IEnumerable<StockMovement>> GetByInventoryItemIdAsync(int inventoryItemId);
    Task<IEnumerable<StockMovement>> GetByClientIdAsync(int clientId);
}
