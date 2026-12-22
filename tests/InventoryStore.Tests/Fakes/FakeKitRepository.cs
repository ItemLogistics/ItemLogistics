using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class FakeKitRepository : IKitRepository
{
    public KitCheckout? Checkout { get; set; }

    public Task RemoveComponentsReferencingItemAsync(int componentItemId) => throw new NotSupportedException();
    public Task<IEnumerable<KitCheckout>> GetActiveByKitAsync(int kitItemId) => throw new NotSupportedException();
    public Task DeleteByKitItemIdAsync(int kitItemId) => throw new NotSupportedException();
}
