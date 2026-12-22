using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class KitRepository : IKitRepository
{
    private readonly AppDbContext _context;

    public KitRepository(AppDbContext context)
    {
        _context = context;
    }

    // ── Components ─────────────────────────────────────────────────────
    public async Task RemoveComponentsReferencingItemAsync(int componentItemId) =>
        await _context.KitComponents
            .Where(c => c.ComponentItemId == componentItemId)
            .ExecuteDeleteAsync();

    // ── Kit checkouts ──────────────────────────────────────────────────
    public async Task<IEnumerable<KitCheckout>> GetActiveByKitAsync(int kitItemId) =>
        await _context.KitCheckouts
            .Where(k => k.KitItemId == kitItemId && k.CheckedInAt == null && !k.IsLost)
            .OrderByDescending(k => k.CheckedOutAt)
            .ToListAsync();

    public async Task DeleteByKitItemIdAsync(int kitItemId)
    {
        var checkouts = _context.KitCheckouts.Where(k => k.KitItemId == kitItemId);

        // The records of the members stay: some may still be out or lost, and the members' counters include them.
        await _context.CheckoutRecords
            .Where(r => checkouts.Any(k => k.Id == r.KitCheckoutId))
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.KitCheckoutId, (int?)null));
        await checkouts.ExecuteDeleteAsync();
    }

}
