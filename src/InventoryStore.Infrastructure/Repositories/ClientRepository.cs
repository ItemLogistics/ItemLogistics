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

    public async Task<Client?> GetByIdAsync(int id)
        => await _context.Clients.FindAsync(id);

    // Compared here, because SQLite ignores the case only for the letters A to Z
    public async Task<IEnumerable<Client>> SearchAsync(string query)
    {
        query = query.Trim();
        return (await GetAllAsync()).Where(c =>
            new[] { c.DisplayName, c.Phone, c.Number }.Any(v => v is not null && v.Contains(query, StringComparison.OrdinalIgnoreCase))).ToList();
    }

    public async Task<Client?> GetByNumberAsync(string number)
    {
        number = number.Trim();
        var numbers = await _context.Clients.Where(c => c.Number != null).Select(c => new { c.Id, c.Number }).ToListAsync();
        var found = numbers.FirstOrDefault(c => string.Equals(c.Number, number, StringComparison.OrdinalIgnoreCase));
        return found is null ? null : await GetByIdAsync(found.Id);
    }

    // The whole name, because the same person can be stored as "Hans Peter" "Müller" or "Hans" "Peter Müller"
    public async Task<Client?> GetByNameAsync(string firstName, string? lastName)
    {
        var name = new Client { FirstName = firstName, LastName = lastName }.DisplayName;
        return (await GetAllAsync()).OrderBy(c => c.Id).FirstOrDefault(c => string.Equals(c.DisplayName, name, StringComparison.OrdinalIgnoreCase));
    }

    public async Task<Client> CreateAsync(Client client)
    {
        _context.Clients.Add(client);
        await _context.SaveChangesAsync();
        return client;
    }

    public async Task CreateManyAsync(IReadOnlyCollection<Client> clients)
    {
        _context.Clients.AddRange(clients);
        await _context.SaveChangesAsync();
    }

    public async Task UpdateAsync(Client client)
    {
        _context.Clients.Update(client);
        await _context.SaveChangesAsync();
    }

    public async Task DeleteAsync(int id)
    {
        var c = await _context.Clients.FindAsync(id);
        if (c is not null) { _context.Clients.Remove(c); await _context.SaveChangesAsync(); }
    }
}
