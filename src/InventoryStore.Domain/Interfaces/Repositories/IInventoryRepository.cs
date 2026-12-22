using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IInventoryRepository
{
    Task<IEnumerable<InventoryItem>> GetAllAsync();
    Task<InventoryItem?> GetByIdAsync(int id);
    Task<IEnumerable<InventoryItem>> SearchAsync(string query);
    Task<InventoryItem> CreateAsync(InventoryItem item);
    Task UpdateAsync(InventoryItem item);
    Task DeleteAsync(int id);
    Task<IEnumerable<(string Location, int Count)>> GetAllLocationsAsync();
    Task BulkUpdateLocationAsync(string from, string? to);
    Task ConvertTypeAsync(int id, int newTypeValue);
    Task SetTagsAsync(int itemId, IEnumerable<int> tagIds);
}
