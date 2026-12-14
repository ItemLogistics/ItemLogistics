namespace InventoryStore.Application.Services;

// Thrown when the quantity was edited in a window that had been opened before the stock changed.
// The edit window reads Current, so that saving again counts as a decision made with the new number.
public class StockChangedException : InvalidOperationException
{
    public int Current { get; }

    public StockChangedException(int current)
        : base(T("The quantity has changed to {0} in the meantime, so nothing was saved. Check the quantity and save again.", current))
        => Current = current;
}
