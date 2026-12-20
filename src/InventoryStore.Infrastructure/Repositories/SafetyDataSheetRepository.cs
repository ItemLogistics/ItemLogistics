using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

// The Inventory page reads every sheet; the SDS routes are answered by Node since #65 step 7g (server/src/modules/sds).
public class SafetyDataSheetRepository : ISafetyDataSheetRepository
{
    private readonly AppDbContext _context;

    public SafetyDataSheetRepository(AppDbContext context)
    {
        _context = context;
    }

    public async Task<IEnumerable<SafetyDataSheet>> GetAllAsync() =>
        await _context.SafetyDataSheets
            .OrderByDescending(s => s.FetchedAt)
            .ToListAsync();
}
