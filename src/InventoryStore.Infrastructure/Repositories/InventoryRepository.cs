using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class InventoryRepository : IInventoryRepository
{
    private readonly AppDbContext _context;

    public InventoryRepository(AppDbContext context)
    {
        _context = context;
    }

    public async Task<IEnumerable<InventoryItem>> GetAllAsync() =>
        await _context.InventoryItems
            .Include(i => i.Category)
            .Include(i => i.SelectedMetadata)
            .Include(i => i.Tags)
            // Kit members (and their stock) so a kit's buildable count can be computed.
            .Include("Components.ComponentItem")
            .OrderBy(i => i.Name)
            .ToListAsync();

    public async Task<InventoryItem?> GetByIdAsync(int id) =>
        await _context.InventoryItems
            .Include(i => i.Category)
            .Include(i => i.SelectedMetadata)
            .Include(i => i.Tags)
            .Include("Components.ComponentItem")
            .FirstOrDefaultAsync(i => i.Id == id);

    public async Task<IEnumerable<InventoryItem>> SearchAsync(string query)
    {
        var lower = query.ToLower();
        return await _context.InventoryItems
            .Include(i => i.Category)
            .Include(i => i.SelectedMetadata)
            .Include(i => i.Tags)
            .Include("Components.ComponentItem")
            .Where(i => i.Name.ToLower().Contains(lower)
                     || (i.SKU != null && i.SKU.ToLower().Contains(lower))
                     || (i.Location != null && i.Location.ToLower().Contains(lower))
                     || (i.Description != null && i.Description.ToLower().Contains(lower))
                     || (i.Category != null && i.Category.Name.ToLower().Contains(lower))
                     || i.Tags.Any(t => t.Name.ToLower().Contains(lower)))
            .OrderBy(i => i.Name)
            .ToListAsync();
    }

    public async Task<IReadOnlyList<InventoryItem>> GetBySkuAsync(string sku)
    {
        // Compared here, because SQLite ignores the case only for the letters A to Z
        var skus = await _context.InventoryItems.Where(i => i.SKU != null).Select(i => new { i.Id, i.SKU }).ToListAsync();
        var ids  = skus.Where(i => string.Equals(i.SKU, sku, StringComparison.OrdinalIgnoreCase)).Select(i => i.Id).ToList();
        return ids.Count == 0 ? [] : (await GetAllAsync()).Where(i => ids.Contains(i.Id)).ToList();
    }

    public async Task<IEnumerable<InventoryItem>> GetLowStockAsync()
    {
        var all = await _context.InventoryItems
            .Include(i => i.Category)
            .Include(i => i.SelectedMetadata)
            .Include(i => i.Tags)
            .Include("Components.ComponentItem")
            .ToListAsync();
        return all
            .Where(i => i.IsLowStock)
            .OrderBy(i => i.AvailableQuantity);
    }

    public async Task<IEnumerable<InventoryItem>> GetPublicAsync() =>
        await _context.InventoryItems
            .Include(i => i.Category)
            .Include(i => i.SelectedMetadata)
            .Include(i => i.Tags)
            .Where(i => i.IsPublic)
            .OrderBy(i => i.Name)
            .ToListAsync();

    public async Task<InventoryItem> CreateAsync(InventoryItem item)
    {
        _context.InventoryItems.Add(item);
        await _context.SaveChangesAsync();
        return item;
    }

    public async Task UpdateAsync(InventoryItem item)
    {
        _context.InventoryItems.Update(item);
        await _context.SaveChangesAsync();
    }

    public async Task DeleteAsync(int id)
    {
        var item = await _context.InventoryItems.FindAsync(id);
        if (item is not null)
        {
            _context.InventoryItems.Remove(item);
            await _context.SaveChangesAsync();
        }
    }

    public Task<int> CountAsync() => _context.InventoryItems.CountAsync();

    public async Task<int> TotalQuantityAsync() =>
        await _context.InventoryItems.SumAsync(i => (int?)i.Quantity) ?? 0;

    public async Task<IEnumerable<(string Location, int Count)>> GetAllLocationsAsync()
    {
        var rows = await _context.InventoryItems
            .Where(i => i.Location != null && i.Location != "")
            .GroupBy(i => i.Location!)
            .Select(g => new { Location = g.Key, Count = g.Count() })
            .OrderBy(x => x.Location)
            .ToListAsync();
        return rows.Select(r => (r.Location, r.Count));
    }

    public async Task BulkUpdateLocationAsync(string from, string? to)
    {
        await _context.InventoryItems
            .Where(i => i.Location == from)
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.Location, to));
    }

    public async Task SetTagsAsync(int itemId, IEnumerable<int> tagIds)
    {
        var item = await _context.InventoryItems
            .Include(i => i.Tags)
            .FirstOrDefaultAsync(i => i.Id == itemId);
        if (item is null) return;

        var ids = tagIds.Distinct().ToHashSet();
        item.Tags.Clear();
        if (ids.Count > 0)
        {
            var tags = await _context.Tags.Where(t => ids.Contains(t.Id)).ToListAsync();
            foreach (var t in tags) item.Tags.Add(t);
        }
        await _context.SaveChangesAsync();
    }

    public async Task ConvertTypeAsync(int id, int newTypeValue)
    {
        // Older versions allowed converting while maintenance was open, so that count comes from the visits.
        await _context.Database.ExecuteSqlRawAsync("""
            UPDATE InventoryItems SET ItemType = {0}, CheckedOutCount = 0, LostCount = 0,
                OutForMaintenanceCount = (SELECT COALESCE(SUM(Quantity), 0) FROM MaintenanceVisits
                                          WHERE InventoryItemId = {1} AND ReturnedAt IS NULL)
            WHERE Id = {1}
            """, newTypeValue, id);
        _context.ChangeTracker.Clear();
    }
}
