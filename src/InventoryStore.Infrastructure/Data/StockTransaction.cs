using InventoryStore.Application.Interfaces.Services;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Data;

public class StockTransaction : IStockTransaction
{
    // One for the whole process: a kit touches many items, so locks per item would have to be taken in order.
    private static readonly SemaphoreSlim Gate = new(1, 1);

    private readonly AppDbContext _context;
    private readonly List<Func<Task>> _messages = new();
    private bool _running;
    private bool _failed;

    public StockTransaction(AppDbContext context) => _context = context;

    public async Task<T> RunAsync<T>(Func<Task<T>> work)
    {
        if (_running) return await JoinAsync(work);

        T result;
        await Gate.WaitAsync();
        _running = true;
        try
        {
            // Otherwise a query returns the numbers this request read before it had to wait.
            _context.ChangeTracker.Clear();
            await using var transaction = await _context.Database.BeginTransactionAsync();
            result = await work();
            if (_failed) throw new InvalidOperationException("A part of this stock change failed, so none of it was saved.");
            // Queued with the change (#65 step 6, QueuedMessages): a message that cannot be written fails the change
            foreach (var message in _messages) await message();
            await transaction.CommitAsync();
        }
        finally
        {
            // After a failure the context still holds the unsaved values, and the next save would store them.
            _messages.Clear();
            _context.ChangeTracker.Clear();
            _running = false;
            _failed = false;
            Gate.Release();
        }

        return result;
    }

    // For work that replaces the whole database, or Node's write of a sign-in (#65 step 5): no stock change runs in the
    // meantime, so stock changes sent back to back cannot keep SQLite's lock from that write past its wait.
    public static async Task<T> PauseAsync<T>(Func<Task<T>> work)
    {
        await Gate.WaitAsync();
        try { return await work(); }
        finally { Gate.Release(); }
    }

    internal static Task PauseAsync(Func<Task> work) => PauseAsync(async () => { await work(); return true; });

    public void AfterCommit(Func<Task> message)
    {
        if (!_running) throw new InvalidOperationException("Messages can only be added while a stock change is running.");
        _messages.Add(message);
    }

    private async Task<T> JoinAsync<T>(Func<Task<T>> work)
    {
        try
        {
            return await work();
        }
        catch
        {
            // Even if the caller handles the error, half a change must not be saved.
            _failed = true;
            throw;
        }
    }
}
