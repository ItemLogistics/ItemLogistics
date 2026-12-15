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

// ItemType is intentionally excluded — an item's type cannot change after creation.
public record UpdateInventoryItemDto(
    string Name,
    int Quantity,
    string? Description,
    string? Location,
    string? SKU,
    int MinimumQuantity,
    string? ScanWarning,
    int? CategoryId,
    DateOnly? ExpiryDate,
    int? SelectedMetadataId = null,
    IReadOnlyList<string>? Tags = null,
    bool AllowPartial = false,
    // Null leaves the setting as it is, so a caller that does not know the field cannot switch it off.
    bool? LocationRequired = null,
    // The quantity the user saw before editing. Null skips the check for a change made in the meantime.
    int? OpeningQuantity = null,
    // The same for the location. If it was not changed, the item keeps the one it has now.
    string? OpeningLocation = null,
    // Gives the next number of this template to an item that has no SKU yet
    int? NumberTemplateId = null
);
