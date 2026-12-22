using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IKitRepository
{
    // ── Components (kit contents) ──────────────────────────────────────
    // Removes every kit-member line that points at the given item (used when that item is deleted).
    Task RemoveComponentsReferencingItemAsync(int componentItemId);

    // ── Kit checkouts (a kit handed out as a unit) ─────────────────────
    Task<IEnumerable<KitCheckout>> GetActiveByKitAsync(int kitItemId);
    // Deletes a kit's own checkout groups (its member CheckoutRecords are cleared separately).
    Task DeleteByKitItemIdAsync(int kitItemId);
}
