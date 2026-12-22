using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class CheckoutRepository : ICheckoutRepository
{
    private readonly AppDbContext _context;

    public CheckoutRepository(AppDbContext context)
    {
        _context = context;
    }

    public async Task<IEnumerable<CheckoutRecord>> GetActiveByItemAsync(int inventoryItemId) =>
        await _context.CheckoutRecords
            .Where(r => r.InventoryItemId == inventoryItemId && r.CheckedInAt == null && !r.IsLost)
            .OrderByDescending(r => r.CheckedOutAt)
            .ToListAsync();

    public async Task<IEnumerable<CheckoutRecord>> GetLostByItemAsync(int inventoryItemId) =>
        await _context.CheckoutRecords
            .Where(r => r.InventoryItemId == inventoryItemId && r.IsLost)
            .OrderByDescending(r => r.CheckedInAt)
            .ToListAsync();

    public async Task DeleteByInventoryItemIdAsync(int inventoryItemId) =>
        await _context.CheckoutRecords
            .Where(r => r.InventoryItemId == inventoryItemId)
            .ExecuteDeleteAsync();
}
