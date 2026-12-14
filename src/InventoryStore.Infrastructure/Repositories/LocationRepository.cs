using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class LocationRepository : ILocationRepository
{
    private readonly AppDbContext _context;

    public LocationRepository(AppDbContext context) => _context = context;

    public async Task<IReadOnlyList<Location>> GetAllAsync() => await _context.Locations.OrderBy(l => l.Id).ToListAsync();

    public Task<Location?> GetByIdAsync(int id) => _context.Locations.FirstOrDefaultAsync(l => l.Id == id);

    public Task<Location?> GetByNameAsync(string name) => _context.Locations.FirstOrDefaultAsync(l => l.Name == name);

    public async Task<Location> CreateAsync(Location location)
    {
        _context.Locations.Add(location);
        await _context.SaveChangesAsync();
        return location;
    }

    public async Task UpdateAsync(Location location)
    {
        _context.Locations.Update(location);
        await _context.SaveChangesAsync();
    }

    public async Task DeleteAsync(Location location)
    {
        _context.Locations.Remove(location);
        await _context.SaveChangesAsync();
    }
}
