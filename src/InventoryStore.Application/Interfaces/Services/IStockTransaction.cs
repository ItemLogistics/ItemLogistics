using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

// Stock changes run one after the other, and each is saved completely or not at all.
public interface IStockTransaction
{
    // Read everything the change depends on inside the work: what was loaded before may be out of date.
    // A call from within the work joins the change that is already running.
    Task<T> RunAsync<T>(Func<Task<T>> work);

    Task RunAsync(Func<Task> work) => RunAsync(async () => { await work(); return true; });

    // Webhooks and push messages go out once the change is saved, and not at all if it fails.
    void AfterCommit(Func<Task> message);

    // A push message about a checkout or a return: `alone` is sent after the change, but within a batch the push
    // becomes a line of the one message for the whole batch.
    void Push(ItemPush push, Func<Task> alone);

    // Like RunAsync, but the pushes of all the work go out together through `combined`.
    Task<T> RunBatchAsync<T>(Func<Task<T>> work, Func<IReadOnlyList<ItemPush>, Task> combined);
}
