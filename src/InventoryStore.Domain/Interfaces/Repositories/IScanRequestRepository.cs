using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IScanRequestRepository
{
    Task<ScanRequest?> GetAsync(int userId, string requestId);
    Task CreateAsync(ScanRequest request);

    // Removes the requests made before the given time; returns how many
    Task<int> DeleteOlderThanAsync(DateTime before);
}
