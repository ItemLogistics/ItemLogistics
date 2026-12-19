using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

// Stock changes run one after the other, and each is saved completely or not at all.
public interface IStockTransaction
{
    // Read everything the change depends on inside the work: what was loaded before may be out of date.
    // A call from within the work joins the change that is already running.
    Task<T> RunAsync<T>(Func<Task<T>> work);

    Task RunAsync(Func<Task> work) => RunAsync(async () => { await work(); return true; });

    // Webhooks and push messages are queued with the change, before it is saved: none if it fails (#65 step 6).
    void AfterCommit(Func<Task> message);

    // A push message about a checkout or a return: `alone` is queued with the change, but within a batch the push
    // becomes a line of the one message for the whole batch.
    void Push(ItemPush push, Func<Task> alone);

    // Like RunAsync, but the pushes of all the work are queued together through `combined`.
    Task<T> RunBatchAsync<T>(Func<Task<T>> work, Func<IReadOnlyList<ItemPush>, Task> combined);
}
