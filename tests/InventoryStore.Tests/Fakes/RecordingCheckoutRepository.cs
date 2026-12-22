using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Tests.Fakes;

public class RecordingCheckoutRepository : ICheckoutRepository
{
    public List<CheckoutRecord> Records { get; } = new();

    public Task<IEnumerable<CheckoutRecord>> GetActiveByItemAsync(int inventoryItemId) => throw new NotSupportedException();
    public Task<IEnumerable<CheckoutRecord>> GetLostByItemAsync(int inventoryItemId) => throw new NotSupportedException();
    public Task DeleteByInventoryItemIdAsync(int inventoryItemId) => throw new NotSupportedException();
}
