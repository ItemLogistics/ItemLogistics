using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

// For tests on lists in memory, where nothing has to wait or be rolled back.
public class FakeStockTransaction : IStockTransaction
{
    public Task<T> RunAsync<T>(Func<Task<T>> work) => work();
    public void AfterCommit(Func<Task> message) { }
    public void Push(ItemPush push, Func<Task> alone) { }
    public Task<T> RunBatchAsync<T>(Func<Task<T>> work, Func<IReadOnlyList<ItemPush>, Task> combined) => work();
}
