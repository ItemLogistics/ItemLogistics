using System.Collections.Concurrent;
using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Services;

/// <summary>
/// The lists that are being booked right now, by user and request id. The same list sent again while the first is still
/// running (a double tap, a retry after a lost answer) waits for it and gets its answer, or its error. Once a booking is
/// done, the saved request in the database answers repeats (see MoveService).
/// </summary>
public sealed class BookedRequests
{
    private readonly ConcurrentDictionary<string, Lazy<Task<ScanMoveResultDto>>> _running = new();

    public async Task<ScanMoveResultDto> OnceAsync(string key, Func<Task<ScanMoveResultDto>> book)
    {
        var booking = _running.GetOrAdd(key, _ => new Lazy<Task<ScanMoveResultDto>>(book));
        try
        {
            return await booking.Value;
        }
        finally
        {
            // Done, saved or not: what comes now is read from the database
            _running.TryRemove(new KeyValuePair<string, Lazy<Task<ScanMoveResultDto>>>(key, booking));
        }
    }

    /// <summary>Waits until the booking of this key ends, if one is running. Its error does not matter here.</summary>
    public async Task WaitAsync(string key)
    {
        if (!_running.TryGetValue(key, out var booking)) return;
        try { await booking.Value; }
        catch { /* not saved; the caller reads what was */ }
    }
}
