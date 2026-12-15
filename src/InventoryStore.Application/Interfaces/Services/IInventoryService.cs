using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface IInventoryService
{
    Task<IEnumerable<InventoryItemDto>> GetAllItemsAsync();
    Task<IEnumerable<InventoryItemDto>> SearchItemsAsync(string query);
    Task<InventoryItemDto?> GetItemAsync(int id);
    Task<InventoryItemDto> CreateItemAsync(CreateInventoryItemDto dto, int userId, string username);
    // The number a template gave the item, if any
    Task<string?> UpdateItemAsync(int id, UpdateInventoryItemDto dto, int userId, string username);
    Task DeleteItemAsync(int id, int userId, string username);
    Task<IEnumerable<InventoryItemDto>> GetLowStockItemsAsync();
    Task<IEnumerable<InventoryItemDto>> GetPublicItemsAsync();
    Task SetItemPublicAsync(int id, bool isPublic);
    Task<int> CountItemsWithoutLocationAsync(int categoryId);
    Task SetItemLocationAsync(int itemId, string? location, int userId, string username);
    Task MoveItemAsync(int itemId, int locationId, int userId, string username);
    Task SetItemCategoryAsync(int itemId, int? categoryId, int userId, string username);
    Task SetItemTagAsync(int itemId, int tagId, bool assigned, int userId, string username);
    Task<string> ExportToCsvAsync();
    Task<(int Imported, int Failed, IReadOnlyList<string> Errors)> ImportFromCsvAsync(Stream csvStream, int userId, string username, bool giveNumbers = false);
    Task<InventoryItemDto> ConvertItemTypeAsync(int id, int userId, string username);
}
