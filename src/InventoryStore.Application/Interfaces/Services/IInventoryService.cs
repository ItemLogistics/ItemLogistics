using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface IInventoryService
{
    Task<IEnumerable<InventoryItemDto>> GetAllItemsAsync();
    Task<InventoryItemDto?> GetItemAsync(int id);
    Task SetItemPublicAsync(int id, bool isPublic);
    Task<int> CountItemsWithoutLocationAsync(int categoryId);
    Task SetItemLocationAsync(int itemId, string? location, int userId, string username);
    Task SetItemCategoryAsync(int itemId, int? categoryId, int userId, string username);
    Task SetItemTagAsync(int itemId, int tagId, bool assigned, int userId, string username);
}
