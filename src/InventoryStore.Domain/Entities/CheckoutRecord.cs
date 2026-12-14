namespace InventoryStore.Domain.Entities;

public class CheckoutRecord
{
    public int Id { get; set; }
    public int InventoryItemId { get; set; }
    public string CheckedOutBy { get; set; } = string.Empty;
    public int Quantity { get; set; } = 1;
    public DateTime CheckedOutAt { get; set; } = DateTime.UtcNow;
    public DateTime? CheckedInAt { get; set; }
    public bool IsLost { get; set; } = false;
    public string? Notes { get; set; }
    public int? ClientId { get; set; }
    public string? JobNumber { get; set; }

    // Lost for good. The pieces are taken out of the quantity, so the record is no longer lost (IsLost),
    // and CheckedInAt keeps the day it was lost.
    public DateTime? WrittenOffAt { get; set; }
    public string? WrittenOffBy { get; set; }

    // Set when this record is a reusable member of a kit checkout; null for a standalone item checkout.
    public int? KitCheckoutId { get; set; }

    public bool IsCheckedIn => CheckedInAt.HasValue;
    public bool IsOut => !CheckedInAt.HasValue && !IsLost;
}
