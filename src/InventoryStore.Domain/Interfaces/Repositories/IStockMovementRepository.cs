using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IStockMovementRepository
{
    Task AddAsync(StockMovement movement);
    Task<IEnumerable<StockMovement>> GetByInventoryItemIdAsync(int inventoryItemId);
}
