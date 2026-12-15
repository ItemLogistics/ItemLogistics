using System.Text.Json;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

/// <summary>A row of a list that was refused. Nothing of the list was saved.</summary>
public class ScanRowException(int row, string message) : InvalidOperationException(message)
{
    public int Row { get; } = row;
}

/// <summary>The list was discarded before (see <see cref="MoveService.FindAsync"/>): its id books nothing any more.</summary>
public class ScanDiscardedException() : InvalidOperationException(T("This list was discarded."));

/// <summary>
/// Books a list of scanned items in one step (Terminal "Scan several"): to a person, onto a shelf, or back. It uses the
/// usual checkout, check-in, use and move of one item, all in one stock change, so one refused row saves nothing.
/// </summary>
public class MoveService : IMoveService
{
    public const int MaxRows = 200;
    public const int MaxQuantity = 1_000_000;    // of one row
    public static readonly TimeSpan Keep = TimeSpan.FromDays(30);    // how long a booked list is known by its request id
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly ICheckoutService _checkouts;
    private readonly IInventoryService _inventoryService;
    private readonly IInventoryRepository _inventory;
    private readonly ICheckoutRepository _records;
    private readonly IKitRepository _kits;
    private readonly ILocationRepository _locations;
    private readonly IClientRepository _clients;
    private readonly IStockTransaction _stock;
    private readonly INtfyService _ntfy;
    private readonly BookedRequests _booked;
    private readonly IScanRequestRepository _requests;
    private readonly TimeProvider _time;

    public MoveService(ICheckoutService checkouts, IInventoryService inventoryService, IInventoryRepository inventory,
        ICheckoutRepository records, IKitRepository kits, ILocationRepository locations, IClientRepository clients,
        IStockTransaction stock, INtfyService ntfy, BookedRequests booked, IScanRequestRepository requests, TimeProvider time)
    {
        _checkouts        = checkouts;
        _inventoryService = inventoryService;
        _inventory        = inventory;
        _records          = records;
        _kits             = kits;
        _locations        = locations;
        _clients          = clients;
        _stock            = stock;
        _ntfy             = ntfy;
        _booked           = booked;
        _requests         = requests;
        _time             = time;
    }

    // Where the list goes: onto a shelf, to a person, or back where it came from (both null).
    private record Target(Location? Shelf, string? Person, int? ClientId);

    public Task<ScanMoveResultDto> MoveAsync(ScanMoveDto request, int userId, string username)
    {
        CheckId(request.RequestId);
        if (request.Rows is not { Count: > 0 })
            throw new InvalidOperationException(T("The list is empty."));
        if (request.Rows.Count > MaxRows)
            throw new InvalidOperationException(T("At most {0} items can be booked at once.", MaxRows));
        CheckRows(request.Rows);

        return _booked.OnceAsync(Key(userId, request.RequestId), () => BookAsync(request, userId, username));
    }

    public async Task<ScanMoveResultDto?> FindAsync(string requestId, int userId)
    {
        CheckId(requestId);
        // A booking of it that is still running is waited for, so that the answer is final
        await _booked.WaitAsync(Key(userId, requestId));

        // Not booked: from now on it is discarded, so that a request with this id that arrives late (a slow network, a
        // proxy) books nothing. In the stock change, so that a booking of it comes either before or not at all.
        return await _stock.RunAsync<ScanMoveResultDto?>(async () =>
        {
            if (await _requests.GetAsync(userId, requestId) is { } saved) return saved.Discarded ? null : Read(saved);
            await SaveAsync(new ScanRequest { UserId = userId, RequestId = requestId, Discarded = true });
            return null;
        });
    }

    /// <summary>
    /// Whether a request about a list comes from a page of another account than the one signed in now
    /// (<see cref="SignInRules.AccountKey"/>). A request without an account (a script) counts as the account signed in.
    /// </summary>
    public static bool IsOtherAccount(string? sent, string current) =>
        !string.IsNullOrEmpty(sent) && !string.Equals(sent, current, StringComparison.Ordinal);

    /// <summary>The roles that may book a list and ask about one: those that check out, return, use and move one item.</summary>
    public static readonly string[] Roles = ["Admin", "Manager", "Staff"];

    private static string Key(int userId, string requestId) => $"{userId}:{requestId}";

    private static void CheckId(string? requestId)
    {
        if (string.IsNullOrWhiteSpace(requestId) || requestId.Length > 100)
            throw new InvalidOperationException(T("The request has no valid id."));
    }

    private static ScanMoveResultDto Read(ScanRequest saved) =>
        JsonSerializer.Deserialize<ScanMoveResultDto>(saved.Result, Json) ?? new ScanMoveResultDto(0, []);

    // What can be told without the database, so that a broken row is refused with its number and not as a crash
    private static void CheckRows(IReadOnlyList<ScanMoveRowDto?> rows)
    {
        for (var i = 0; i < rows.Count; i++)
        {
            var problem = rows[i] switch
            {
                null => T("This row is empty."),
                { ItemId: < 1 } => T("Item not found."),
                { Quantity: < 1 } => T("Quantity must be at least 1."),
                { Quantity: > MaxQuantity } => T("Quantity must be at most {0}.", MaxQuantity),
                _ => null
            };
            if (problem is not null) throw new ScanRowException(i, problem);
        }
    }

    private Task<ScanMoveResultDto> BookAsync(ScanMoveDto request, int userId, string username) => _stock.RunBatchAsync(async () =>
    {
        // Booked before, also before a restart: its answer again, and nothing is booked
        if (await _requests.GetAsync(userId, request.RequestId) is { } saved)
            return saved.Discarded ? throw new ScanDiscardedException() : Read(saved);

        var target = await TargetAsync(request);
        var kitCheckouts = new HashSet<int>();
        for (var i = 0; i < request.Rows.Count; i++)
        {
            try
            {
                await BookRowAsync(request.Rows[i], target, request.JobNumber, kitCheckouts, userId, username);
            }
            catch (Exception ex) when (ex is InvalidOperationException or KeyNotFoundException)
            {
                throw new ScanRowException(i, ex.Message);
            }
        }
        var result = new ScanMoveResultDto(request.Rows.Count, await KitsBackAsync(kitCheckouts));

        // Saved with the bookings, in the same transaction: both or neither
        await SaveAsync(new ScanRequest { UserId = userId, RequestId = request.RequestId, Result = JsonSerializer.Serialize(result, Json) });
        return result;
    }, pushes => _ntfy.NotifyBatchAsync(pushes));

    private async Task SaveAsync(ScanRequest request)
    {
        request.CreatedAt = _time.GetUtcNow().UtcDateTime;
        await _requests.DeleteOlderThanAsync(request.CreatedAt - Keep);
        await _requests.CreateAsync(request);
    }

    private async Task<Target> TargetAsync(ScanMoveDto request)
    {
        if (request.LocationId is { } locationId)
            return new Target(await _locations.GetByIdAsync(locationId)
                ?? throw new KeyNotFoundException(T("This location no longer exists.")), null, null);

        if (request.ClientId is { } clientId)
        {
            var client = await _clients.GetByIdAsync(clientId) ?? throw new KeyNotFoundException(T("Client not found."));
            return new Target(null, client.DisplayName, client.Id);
        }

        if (string.IsNullOrWhiteSpace(request.To)) return new Target(null, null, null);
        var (id, name) = await Borrower.FindAsync(_clients, null, request.To.Trim());
        return new Target(null, name, id);
    }

    private async Task BookRowAsync(ScanMoveRowDto row, Target target, string? jobNumber, HashSet<int> kitCheckouts, int userId, string username)
    {
        var quantity = (int)row.Quantity;    // checked before: 1 to MaxQuantity
        var item = await _inventory.GetByIdAsync(row.ItemId) ?? throw new KeyNotFoundException(T("Item not found."));
        if (item is KitItem)
            throw new InvalidOperationException(T("{0} is a kit. Open the kit to check it out or return it.", item.Name));

        if (target.Person is { } person)
        {
            if (item is ReusableItem)
                await _checkouts.CheckOutAsync(new CheckOutItemDto(item.Id, person, quantity, null, target.ClientId, jobNumber), userId, username);
            else
                await _checkouts.ConsumeAsync(new ConsumeItemDto(item.Id, quantity, T("Taken by {0}", person), jobNumber, target.ClientId), userId, username);
            return;
        }

        // Pieces that are out and scanned again come back, also onto a shelf
        var open = item is ReusableItem ? (await _records.GetActiveByItemAsync(item.Id)).ToList() : [];
        if (open.Count > 0)
        {
            await ReturnAsync((ReusableItem)item, open, row, target.Shelf, kitCheckouts, userId, username);
            return;
        }

        if (target.Shelf is null)
            throw new InvalidOperationException(T("{0} is not checked out. Scan a shelf or enter who gets it.", item.Name));
        await _inventoryService.MoveItemAsync(item.Id, target.Shelf.Id, userId, username);
    }

    private async Task ReturnAsync(ReusableItem item, List<CheckoutRecord> open, ScanMoveRowDto row, Location? shelf,
        HashSet<int> kitCheckouts, int userId, string username)
    {
        var record = row.RecordId is { } recordId
            ? open.FirstOrDefault(r => r.Id == recordId) ?? throw new InvalidOperationException(T("This checkout of {0} is no longer open.", item.Name))
            : open.Count == 1 ? open[0] : throw new InvalidOperationException(T("Several people have {0}. Choose whose it is.", item.Name));
        if (row.Quantity > record.Quantity)
            throw new InvalidOperationException(T("{0} has only {1} of them.", record.CheckedOutBy, record.Quantity));

        // Read before the return: pieces on the shelf keep their place
        var othersInStock = item.AvailableQuantity > 0;

        // A part of the pieces: the rest stays out on a record of its own with everything else the same
        if (row.Quantity < record.Quantity)
        {
            var part = record.SplitOff((int)row.Quantity);
            await _records.UpdateAsync(record);
            record = await _records.CreateAsync(part);
        }
        await _checkouts.CheckInAsync(new CheckInItemDto(record.Id, null), userId, username);
        if (record.KitCheckoutId is { } kitCheckout) kitCheckouts.Add(kitCheckout);

        if (shelf is not null && item.Location != shelf.Name && (row.MoveAll || !othersInStock || string.IsNullOrWhiteSpace(item.Location)))
            await _inventoryService.MoveItemAsync(item.Id, shelf.Id, userId, username);
    }

    // Kits whose parts are all back now, but which are still out themselves
    private async Task<IReadOnlyList<KitBackDto>> KitsBackAsync(IEnumerable<int> kitCheckoutIds)
    {
        var back = new List<KitBackDto>();
        foreach (var id in kitCheckoutIds)
        {
            if (await _kits.GetCheckoutAsync(id) is not { IsOut: true } kitCheckout) continue;
            if (kitCheckout.ComponentCheckouts.Any(r => r.IsOut)) continue;
            var kit = await _inventory.GetByIdAsync(kitCheckout.KitItemId);
            back.Add(new KitBackDto(kitCheckout.KitItemId, kit?.Name ?? kitCheckout.KitItemId.ToString()));
        }
        return back;
    }
}
