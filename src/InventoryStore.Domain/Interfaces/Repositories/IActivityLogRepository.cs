using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IActivityLogRepository
{
    Task<ActivityLog> CreateAsync(ActivityLog log);
}
