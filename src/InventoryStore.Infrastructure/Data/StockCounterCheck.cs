using InventoryStore.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Data;

// Stock changes were not always saved completely, so older databases can hold counters that do not match
// the records. Which side is right cannot be told from here, so this only reports.
public static class StockCounterCheck
{
    public static async Task<List<string>> FindDifferencesAsync(AppDbContext context)
    {
        var items = await context.InventoryItems.OfType<ReusableItem>().AsNoTracking()
            // The columns belong to reusable items only, so a converted consumable may still hold NULL.
            .Select(i => new
            {
                i.Id, i.Name,
                CheckedOutCount        = (int?)i.CheckedOutCount ?? 0,
                LostCount              = (int?)i.LostCount ?? 0,
                OutForMaintenanceCount = (int?)i.OutForMaintenanceCount ?? 0
            })
            .ToListAsync();
        var checkedOut = await context.CheckoutRecords.Where(r => r.CheckedInAt == null && !r.IsLost)
            .GroupBy(r => r.InventoryItemId).ToDictionaryAsync(g => g.Key, g => g.Sum(r => r.Quantity));
        var lost = await context.CheckoutRecords.Where(r => r.IsLost)
            .GroupBy(r => r.InventoryItemId).ToDictionaryAsync(g => g.Key, g => g.Sum(r => r.Quantity));
        var maintenance = await context.MaintenanceVisits.Where(v => v.ReturnedAt == null)
            .GroupBy(v => v.InventoryItemId).ToDictionaryAsync(g => g.Key, g => g.Sum(v => v.Quantity));

        var differences = new List<string>();
        foreach (var item in items)
        {
            Compare("checked out", item.CheckedOutCount, checkedOut);
            Compare("lost", item.LostCount, lost);
            Compare("in maintenance", item.OutForMaintenanceCount, maintenance);

            void Compare(string what, int counter, Dictionary<int, int> records)
            {
                var recorded = records.GetValueOrDefault(item.Id);
                if (counter != recorded)
                    differences.Add($"Item {item.Id} '{item.Name}': counter says {counter} {what}, records say {recorded}.");
            }
        }
        return differences;
    }
}
