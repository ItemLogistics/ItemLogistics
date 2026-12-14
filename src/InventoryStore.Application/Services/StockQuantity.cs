namespace InventoryStore.Application.Services;

internal static class StockQuantity
{
    public static void EnsurePositive(int quantity)
    {
        if (quantity < 1) throw new InvalidOperationException(T("Quantity must be at least 1."));
    }
}
