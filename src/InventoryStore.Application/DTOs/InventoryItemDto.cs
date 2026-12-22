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

public record CreateInventoryItemDto(
    string Name,
    int Quantity,
    string? Description,
    string? Location,
    string? SKU,
    int MinimumQuantity,
    ItemType ItemType,
    string? ScanWarning,
    int? CategoryId,
    DateOnly? ExpiryDate,
    int? SelectedMetadataId = null,
    IReadOnlyList<string>? Tags = null,
    bool AllowPartial = false,
    bool LocationRequired = false,
    // Gives the next number of this template when no SKU was typed
    int? NumberTemplateId = null
);

public record LocationSummaryDto(int Id, string Name, int Count);
