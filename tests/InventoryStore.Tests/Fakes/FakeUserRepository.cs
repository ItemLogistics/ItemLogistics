using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class FakeUserRepository : IUserRepository
{
    public List<User> All { get; } = [];

    public Task<bool> AnyAsync() => Task.FromResult(All.Count > 0);
    public Task<User?> GetByUsernameAsync(string username) => Task.FromResult(All.Find(u => u.Username == username));
    public Task<User?> GetByEmailAsync(string email) => Task.FromResult(All.Find(u => u.Email == email));
    public Task<User> CreateAsync(User user)
    {
        All.Add(user);
        return Task.FromResult(user);
    }

    public Task<User?> GetByIdAsync(int id) => throw new NotSupportedException();
    public Task<IEnumerable<User>> GetAllAsync() => throw new NotSupportedException();
    public Task UpdateAsync(User user) => throw new NotSupportedException();
    public Task SetLastLoginAsync(int id, DateTime at) => throw new NotSupportedException();
    public Task DeleteAsync(int id) => throw new NotSupportedException();
    public Task<User?> GetAdminAsync() => throw new NotSupportedException();
}
