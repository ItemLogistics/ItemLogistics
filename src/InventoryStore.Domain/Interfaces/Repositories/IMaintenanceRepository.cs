using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IMaintenanceRepository
{
    // Per-item schedule (1:1).
    Task<MaintenanceSchedule?> GetScheduleAsync(int inventoryItemId);
    Task<MaintenanceSchedule> UpsertScheduleAsync(MaintenanceSchedule schedule);

    // Out-for-maintenance visits.
    Task<MaintenanceVisit?> GetOpenVisitAsync(int inventoryItemId);
    Task<MaintenanceVisit> CreateVisitAsync(MaintenanceVisit visit);
    Task UpdateVisitAsync(MaintenanceVisit visit);
}
