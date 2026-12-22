using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class FakeClientRepository : IClientRepository
{
    public List<Client> Clients { get; } = new();

    public Task<Client?> GetByNumberAsync(string number) =>
        Task.FromResult(Clients.FirstOrDefault(c => string.Equals(c.Number, number.Trim(), StringComparison.OrdinalIgnoreCase)));

    public Task<IEnumerable<Client>> GetAllAsync() => Task.FromResult<IEnumerable<Client>>(Clients);
}
