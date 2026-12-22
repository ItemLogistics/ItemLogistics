using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IMaintenanceRepository
{
    // Per-item schedule (1:1).
    Task<MaintenanceSchedule?> GetScheduleAsync(int inventoryItemId);

    // Out-for-maintenance visits.
    Task<MaintenanceVisit?> GetOpenVisitAsync(int inventoryItemId);
}
