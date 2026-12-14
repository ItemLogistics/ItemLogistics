using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

/// <summary>The checkouts in the window of a client and in Reports > Checked Out, with one filter for both.</summary>
public class CheckoutListService : ICheckoutListService
{
    private readonly ICheckoutRepository _checkouts;
    private readonly IInventoryRepository _inventory;
    private readonly IClientRepository _clients;
    private readonly IKitRepository _kits;
    private readonly IAppTimeZone _clock;
    private readonly TimeProvider _time;

    public CheckoutListService(ICheckoutRepository checkouts, IInventoryRepository inventory, IClientRepository clients,
        IKitRepository kits, IAppTimeZone clock, TimeProvider time)
    {
        _checkouts = checkouts;
        _inventory = inventory;
        _clients   = clients;
        _kits      = kits;
        _clock     = clock;
        _time      = time;
    }

    public async Task<IReadOnlyList<CheckoutRow>> GetAsync(CheckoutFilter filter)
    {
        var records = filter switch
        {
            { ClientId: { } client }      => await _checkouts.GetByClientIdAsync(client),
            { Show: CheckoutState.Out }   => await _checkouts.GetAllActiveAsync(),
            _                             => await _checkouts.GetAllAsync()
        };
        var items   = (await _inventory.GetAllAsync()).ToDictionary(i => i.Id);
        var clients = (await _clients.GetAllAsync()).ToDictionary(c => c.Id, c => c.DisplayName);
        var kits    = await _kits.GetKitItemIdsAsync();
        var now     = _time.GetUtcNow().UtcDateTime;
        var (from, to) = DayRange.Utc(_clock.Zone, filter.FromDay, filter.ToDay);

        var rows = records
            .Where(r => filter.Show == CheckoutState.All || CheckoutStanding.Of(r) == CheckoutStanding.Of(filter.Show))
            .Select(Map)
            .Where(row => row.EndedAt is not { } ended || ended >= from && ended <= to)
            .Where(row => !filter.OnlyOverdue || row.IsOverdue)
            .Where(row => filter.Text is null || Contains(row, filter.Text));

        // What is out the longest comes first, everything else from new to old
        return (filter.Show == CheckoutState.Out
            ? rows.OrderBy(r => r.CheckedOutAt)
            : rows.OrderByDescending(r => r.EndedAt ?? DateTime.MaxValue).ThenByDescending(r => r.CheckedOutAt)).ToList();

        CheckoutRow Map(CheckoutRecord r)
        {
            var item = items.GetValueOrDefault(r.InventoryItemId);
            var kit  = r.KitCheckoutId is { } checkout && kits.TryGetValue(checkout, out var id) ? items.GetValueOrDefault(id) : null;
            return new CheckoutRow(r.Id, r.InventoryItemId, item?.Name ?? T("Unknown"), item?.Location, item?.SKU, kit?.Name,
                r.CheckedOutBy, r.ClientId, r.ClientId is { } c ? clients.GetValueOrDefault(c) : null,
                r.Quantity, r.CheckedOutAt, r.CheckedInAt, r.WrittenOffAt, r.WrittenOffBy, r.JobNumber, r.Notes,
                CheckoutStanding.Of(r), (int)((r.CheckedInAt ?? now) - r.CheckedOutAt).TotalDays);
        }
    }

    private static bool Contains(CheckoutRow row, string text) =>
        new[] { row.ItemName, row.KitName, row.SKU, row.ItemLocation, row.CheckedOutBy, row.ClientName, row.JobNumber }
            .Any(value => value is not null && value.Contains(text, StringComparison.OrdinalIgnoreCase));
}
