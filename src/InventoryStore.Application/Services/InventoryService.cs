using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class InventoryService : IInventoryService
{
    private readonly IInventoryRepository _inventoryRepository;
    private readonly IActivityLogRepository _activityLogRepository;
    private readonly ICategoryRepository _categoryRepository;
    private readonly ITagRepository _tagRepository;
    private readonly ILocationService _locations;
    private readonly IStockTransaction _stock;

    public InventoryService(
        IInventoryRepository inventoryRepository,
        IActivityLogRepository activityLogRepository,
        ICategoryRepository categoryRepository,
        ITagRepository tagRepository,
        ILocationService locations,
        IStockTransaction stock)
    {
        _inventoryRepository  = inventoryRepository;
        _activityLogRepository = activityLogRepository;
        _categoryRepository   = categoryRepository;
        _tagRepository        = tagRepository;
        _locations            = locations;
        _stock                = stock;
    }

    public async Task<IEnumerable<InventoryItemDto>> GetAllItemsAsync()
        => (await _inventoryRepository.GetAllAsync()).Select(MapToDto);

    public async Task<InventoryItemDto?> GetItemAsync(int id)
    {
        var item = await _inventoryRepository.GetByIdAsync(id);
        return item is null ? null : MapToDto(item);
    }

    private async Task EnsureLocationAsync(InventoryItem item, string? location, int? categoryId, bool locationRequired)
    {
        // Kits hold no stock of their own, so they never need a location.
        if (item is KitItem || !string.IsNullOrWhiteSpace(location)) return;

        if (locationRequired)
            throw new InvalidOperationException(T("Location is required for this item."));

        if (categoryId.HasValue
            && await _categoryRepository.GetByIdAsync(categoryId.Value) is { LocationRequired: true } category)
            throw new InvalidOperationException(T("Location is required for items in category '{0}'.", category.Name));
    }

    // A location that was not changed stays as it is written, even if another one differs only in upper and lower case.
    private async Task<string?> LocationNameAsync(string? entered, string? current) =>
        string.IsNullOrWhiteSpace(entered)          ? null
        : entered.Trim() == current?.Trim()         ? current
        : await _locations.FindOrCreateAsync(entered);

    public Task SetItemPublicAsync(int id, bool isPublic) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException($"Inventory item {id} not found.");
        item.IsPublic  = isPublic;
        item.UpdatedAt = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);
    });

    internal static InventoryItemDto MapToDto(InventoryItem item)
    {
        var (itemType, checkedOut, lost) = item switch
        {
            ReusableItem r  => (ItemType.Reusable,   r.CheckedOutCount, r.LostCount),
            KitItem         => (ItemType.Kit,         0,                 0),
            ConsumableItem  => (ItemType.Consumable,  0,                 0),
            _               => throw new InvalidOperationException($"Unknown item type: {item.GetType().Name}")
        };

        var (allowPartial, buildable, components) = KitFields(item);

        return new InventoryItemDto(
            item.Id, item.Name, item.Quantity, item.AvailableQuantity,
            item.Description, item.Location, item.SKU, item.MinimumQuantity,
            itemType, checkedOut, lost, item.IsLowStock,
            item.ScanWarning, item.CreatedAt, item.UpdatedAt,
            item.CategoryId, item.Category?.Name, item.ExpiryDate,
            item.IsPublic, item.Category?.Color,
            item.Tags.OrderBy(t => t.Name).Select(t => new TagDto(t.Id, t.Name)).ToList(),
            item.SelectedMetadata?.ImageUrl, item.SelectedMetadata?.Brand, item.SelectedMetadata?.Category, item.SelectedMetadata?.Description,
            AllowPartial: allowPartial, BuildableQuantity: buildable, Components: components,
            LocationRequired: item.LocationRequired
        );
    }

    // Maps a kit's member lines (with each member's standalone availability) for the DTO layer.
    // Returns defaults for non-kit items.
    internal static (bool AllowPartial, int Buildable, IReadOnlyList<KitComponentDto>? Components) KitFields(InventoryItem item)
    {
        if (item is not KitItem kit) return (false, 0, null);

        var components = kit.Components
            .OrderBy(c => c.ComponentItem?.Name)
            .Select(c => new KitComponentDto(
                c.ComponentItemId,
                c.ComponentItem?.Name ?? T("Unknown"),
                c.ComponentItem?.SKU,
                ComponentItemType(c.ComponentItem),
                c.Quantity,
                c.ComponentItem?.AvailableQuantity ?? 0))
            .ToList();

        return (kit.AllowPartial, kit.AvailableQuantity, components);
    }

    private static ItemType ComponentItemType(InventoryItem? item) => item switch
    {
        ReusableItem => ItemType.Reusable,
        KitItem      => ItemType.Kit,
        _            => ItemType.Consumable
    };

    public async Task<int> CountItemsWithoutLocationAsync(int categoryId)
        => (await _inventoryRepository.GetAllAsync()).Count(i =>
            i is not KitItem && i.CategoryId == categoryId && string.IsNullOrWhiteSpace(i.Location));

    public Task SetItemLocationAsync(int itemId, string? location, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        await EnsureLocationAsync(item, location, item.CategoryId, item.LocationRequired);

        var oldLocation = item.Location;
        item.Location  = await LocationNameAsync(location, oldLocation);
        if (item.Location == oldLocation) return;
        item.UpdatedAt = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = "LocationChanged", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' location changed from '{oldLocation ?? "none"}' to '{item.Location ?? "none"}'"
        });
    });

    public Task SetItemCategoryAsync(int itemId, int? categoryId, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        await EnsureLocationAsync(item, item.Location, categoryId, item.LocationRequired);

        var oldName = item.Category?.Name ?? "none";
        item.CategoryId = categoryId;
        item.UpdatedAt  = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);

        var newName = categoryId.HasValue
            ? (await _categoryRepository.GetByIdAsync(categoryId.Value))?.Name ?? categoryId.ToString()
            : "none";

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = "CategoryChanged", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' category changed from '{oldName}' to '{newName}'"
        });
    });

    public Task SetItemTagAsync(int itemId, int tagId, bool assigned, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        var ids = item.Tags.Select(t => t.Id).ToHashSet();
        if (assigned) ids.Add(tagId);
        else ids.Remove(tagId);

        await _inventoryRepository.SetTagsAsync(itemId, ids);

        var tagName = (await _tagRepository.GetByIdAsync(tagId))?.Name ?? tagId.ToString();
        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = assigned ? "TagAdded" : "TagRemoved", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' tag '{tagName}' {(assigned ? "added" : "removed")}"
        });
    });
}
