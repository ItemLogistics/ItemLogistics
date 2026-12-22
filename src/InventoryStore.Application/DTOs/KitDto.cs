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

// An active kit checkout (a kit handed out as a unit).
public record KitCheckoutDto(
    int Id,
    int KitItemId,
    string CheckedOutBy,
    int Quantity,
    DateTime CheckedOutAt,
    DateTime? CheckedInAt,
    bool IsLost,
    string? Notes,
    int? ClientId,
    string? JobNumber = null
);
