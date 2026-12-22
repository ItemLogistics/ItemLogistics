using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class ClientRepository : IClientRepository
{
    private readonly AppDbContext _context;

    public ClientRepository(AppDbContext context) => _context = context;

    public async Task<IEnumerable<Client>> GetAllAsync()
        => await _context.Clients.OrderBy(c => c.LastName).ThenBy(c => c.FirstName).ToListAsync();

    // Compared here, because SQLite ignores the case only for the letters A to Z
    public async Task<Client?> GetByNumberAsync(string number)
    {
        number = number.Trim();
        var numbers = await _context.Clients.Where(c => c.Number != null).Select(c => new { c.Id, c.Number }).ToListAsync();
        var found = numbers.FirstOrDefault(c => string.Equals(c.Number, number, StringComparison.OrdinalIgnoreCase));
        return found is null ? null : await _context.Clients.FindAsync(found.Id);
    }
}
