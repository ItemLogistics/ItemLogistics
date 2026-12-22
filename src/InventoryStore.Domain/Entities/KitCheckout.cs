namespace InventoryStore.Domain.Entities;

// Records one kit handed out as a unit. Node books it (server/src/stock/kit-book.ts), with the consumables that went
// out in the table KitConsumableAllocations, which has no entity here.
public class KitCheckout
{
    public int Id { get; set; }
    public int KitItemId { get; set; }
    public string CheckedOutBy { get; set; } = string.Empty;
    public int Quantity { get; set; } = 1;
    public DateTime CheckedOutAt { get; set; } = DateTime.UtcNow;
    public DateTime? CheckedInAt { get; set; }
    public bool IsLost { get; set; } = false;
    public string? Notes { get; set; }
    public int? ClientId { get; set; }
    public string? JobNumber { get; set; }

    // Set when the kit was checked in without recording consumable usage, so it shows up on the
    // reconciliation report until someone counts what was actually used.
    public bool NeedsReconciliation { get; set; } = false;
    public DateTime? ReconciledAt { get; set; }
}
