using InventoryStore.Domain.Enums;

namespace InventoryStore.Application.DTOs;

public record InventoryItemDto(
    int Id,
    string Name,
    int Quantity,
    int AvailableQuantity,
    string? Description,
    string? Location,
    string? SKU,
    int MinimumQuantity,
    ItemType ItemType,
    int CheckedOutCount,
    int LostCount,
    bool IsLowStock,
    string? ScanWarning,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    int? CategoryId,
    string? CategoryName,
    DateOnly? ExpiryDate,
    bool IsPublic,
    string? CategoryColor,
    IReadOnlyList<TagDto> Tags,
    string? MetadataImageUrl = null,
    string? MetadataBrand = null,
    string? MetadataCategory = null,
    string? MetadataDescription = null,
    // Kit-only fields (ignored for Consumable/Reusable items).
    bool AllowPartial = false,
    int BuildableQuantity = 0,
    IReadOnlyList<KitComponentDto>? Components = null,
    bool LocationRequired = false
);

public record LocationSummaryDto(int Id, string Name, int Count);
