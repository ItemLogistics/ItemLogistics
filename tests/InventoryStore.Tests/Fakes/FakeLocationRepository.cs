using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class FakeLocationRepository : ILocationRepository
{
    public List<Location> Locations { get; } = new();

    public Task<IReadOnlyList<Location>> GetAllAsync() => Task.FromResult<IReadOnlyList<Location>>(Locations.ToList());
    public Task<Location?> GetByIdAsync(int id) => Task.FromResult(Locations.FirstOrDefault(l => l.Id == id));
    public Task<Location?> GetByNameAsync(string name) => Task.FromResult(Locations.FirstOrDefault(l => l.Name == name));
    public Task UpdateAsync(Location location) => Task.CompletedTask;
    public Task DeleteAsync(Location location) { Locations.Remove(location); return Task.CompletedTask; }

    public Task<Location> CreateAsync(Location location)
    {
        location.Id = Locations.Count + 1;
        Locations.Add(location);
        return Task.FromResult(location);
    }
}
