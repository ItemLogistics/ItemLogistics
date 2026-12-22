using InventoryStore.Domain.Enums;

namespace InventoryStore.Application.DTOs;

// One member line of a kit, with the member's current standalone availability.
public record KitComponentDto(
    int ComponentItemId,
    string Name,
    string? SKU,
    ItemType ItemType,
    int PerKitQuantity,
    int AvailableQuantity
);

