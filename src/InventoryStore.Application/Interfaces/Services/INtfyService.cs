using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface INtfyService
{
    Task NotifyCheckoutAsync(string itemName, string checkedOutBy, string? clientName, int quantity);
    Task NotifyCheckinAsync(string itemName, string checkedInBy, int quantity);
    // Checkouts and returns booked together, as one message.
    Task NotifyBatchAsync(IReadOnlyList<ItemPush> pushes);
    Task NotifyLostAsync(string itemName, string checkedOutBy, int quantity);
    Task NotifyLowStockAsync(int itemId, string itemName, int available, int minimum);
}
