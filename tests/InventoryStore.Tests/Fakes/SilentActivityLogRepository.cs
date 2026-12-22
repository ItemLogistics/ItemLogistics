using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class SilentActivityLogRepository : IActivityLogRepository
{
    public List<ActivityLog> Logs { get; } = new();
    public Task<ActivityLog> CreateAsync(ActivityLog log) { Logs.Add(log); return Task.FromResult(log); }
}
