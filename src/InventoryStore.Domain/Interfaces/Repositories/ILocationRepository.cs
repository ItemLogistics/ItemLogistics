using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface ILocationRepository
{
    Task<IReadOnlyList<Location>> GetAllAsync();
    Task<Location?> GetByIdAsync(int id);
    // The exact spelling only
    Task<Location?> GetByNameAsync(string name);
    Task<Location> CreateAsync(Location location);
    Task UpdateAsync(Location location);
    Task DeleteAsync(Location location);
}
