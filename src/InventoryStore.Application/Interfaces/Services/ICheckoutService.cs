using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface ICheckoutService
{
    Task<ItemStatusDto> GetItemStatusAsync(int inventoryItemId);
}
