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

    /// <summary>
    /// Some of the pieces as a record of their own, not saved yet. It is a copy of every field, also of fields added
    /// later, so client, job number, checkout time and kit stay with both parts. This record keeps the rest.
    /// </summary>
    public CheckoutRecord SplitOff(int quantity)
    {
        if (quantity < 1 || quantity >= Quantity)
            throw new ArgumentOutOfRangeException(nameof(quantity), "A part must leave pieces on both records.");
        var part = (CheckoutRecord)MemberwiseClone();
        part.Id = 0;
        part.Quantity = quantity;
        Quantity -= quantity;
        return part;
    }
}
