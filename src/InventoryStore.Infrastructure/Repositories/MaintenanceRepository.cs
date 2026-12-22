using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class MaintenanceRepository : IMaintenanceRepository
{
    private readonly AppDbContext _context;

    public MaintenanceRepository(AppDbContext context) => _context = context;

    public async Task<MaintenanceSchedule?> GetScheduleAsync(int inventoryItemId)
        => await _context.MaintenanceSchedules
            .FirstOrDefaultAsync(s => s.InventoryItemId == inventoryItemId);

    public async Task<MaintenanceVisit?> GetOpenVisitAsync(int inventoryItemId)
        => await _context.MaintenanceVisits
            .Where(v => v.InventoryItemId == inventoryItemId && v.ReturnedAt == null)
            .OrderByDescending(v => v.OutForMaintenanceAt)
            .FirstOrDefaultAsync();

}
