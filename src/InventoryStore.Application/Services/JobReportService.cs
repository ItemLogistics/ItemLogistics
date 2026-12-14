using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class JobReportService : IJobReportService
{
    private readonly IInventoryRepository _inventory;
    private readonly ICheckoutRepository _checkouts;
    private readonly IStockMovementRepository _movements;
    private readonly IKitRepository _kits;
    private readonly IClientRepository _clients;
    private readonly TimeProvider _time;

    public JobReportService(IInventoryRepository inventory, ICheckoutRepository checkouts,
        IStockMovementRepository movements, IKitRepository kits, IClientRepository clients, TimeProvider time)
    {
        _inventory = inventory;
        _checkouts = checkouts;
        _movements = movements;
        _kits = kits;
        _clients = clients;
        _time = time;
    }

    public async Task<IReadOnlyList<JobSummaryDto>> GetAsync(JobReportFilter? filter = null)
    {
        filter ??= new JobReportFilter();
        var items = (await _inventory.GetAllAsync()).ToDictionary(i => i.Id);
        var clientNames = (await _clients.GetAllAsync()).ToDictionary(c => c.Id, c => c.DisplayName);
        var checkouts = (await _checkouts.GetWithJobNumberAsync()).ToLookup(c => c.JobNumber!, StringComparer.OrdinalIgnoreCase);
        var movements = (await _movements.GetWithJobNumberAsync()).ToLookup(m => m.JobNumber!, StringComparer.OrdinalIgnoreCase);
        var kits = (await _kits.GetWithJobNumberAsync()).ToLookup(k => k.JobNumber!, StringComparer.OrdinalIgnoreCase);
        var now = _time.GetUtcNow().UtcDateTime;

        string NameOf(int itemId) => items.TryGetValue(itemId, out var item) ? item.Name : "Deleted item";
        string? ClientOf(int? clientId) => clientId is { } id ? clientNames.GetValueOrDefault(id) : null;
        bool IsItem(int itemId) => Matches(filter.Item, NameOf(itemId)) || items.TryGetValue(itemId, out var item) && Matches(filter.Item, item.SKU);
        bool IsClient(string who, int? clientId) => Matches(filter.Client, who) || Matches(filter.Client, ClientOf(clientId));

        var jobs = new List<JobSummaryDto>();
        foreach (var job in checkouts.Select(g => g.Key).Union(movements.Select(g => g.Key), StringComparer.OrdinalIgnoreCase))
        {
            if (!Matches(filter.JobNumber, job)) continue;

            var shownCheckouts = checkouts[job].Where(c => IsShown(c, filter.Show) && IsClient(c.CheckedOutBy, c.ClientId) && IsItem(c.InventoryItemId)).ToList();
            // Used items have no client of their own. They belong to the client only if the whole job does.
            // A kit of used items only has no checkout records, its client is stored with the kit.
            var takenByClient = checkouts[job].Select(c => IsClient(c.CheckedOutBy, c.ClientId))
                .Concat(kits[job].Select(k => IsClient(k.CheckedOutBy, k.ClientId))).ToList();
            var stockIsShown = filter.Show is JobLines.All or JobLines.Used
                && (filter.Client is null || takenByClient.Count > 0 && takenByClient.All(yes => yes));
            var shownMovements = stockIsShown ? movements[job].Where(m => IsItem(m.InventoryItemId)).ToList() : [];
            if (shownCheckouts.Count == 0 && shownMovements.Count == 0) continue;

            jobs.Add(new JobSummaryDto(
                job,
                checkouts[job].Select(c => c.CheckedInAt ?? c.CheckedOutAt).Concat(movements[job].Select(m => m.Timestamp)).Max(),
                ConsumablesOf(shownMovements, NameOf),
                ReusablesOf(shownCheckouts, NameOf, ClientOf, now)));
        }
        return jobs.OrderByDescending(j => j.LastActivityAt).ToList();
    }

    private static bool Matches(string? wanted, string? text) =>
        wanted is null || text is not null && text.Contains(wanted, StringComparison.OrdinalIgnoreCase);

    private static bool IsShown(CheckoutRecord checkout, JobLines show) => show switch
    {
        JobLines.All or JobLines.Reusable => true,
        JobLines.Out        => CheckoutStanding.Of(checkout) == "Checked out",
        JobLines.Returned   => CheckoutStanding.Of(checkout) == "Returned",
        JobLines.Lost       => CheckoutStanding.Of(checkout) == "Lost",
        JobLines.WrittenOff => CheckoutStanding.Of(checkout) == "Written off",
        _ => false
    };

    private static List<JobConsumableDto> ConsumablesOf(IEnumerable<StockMovement> movements, Func<int, string> nameOf) =>
        movements.GroupBy(m => m.InventoryItemId)
            .Select(item => new JobConsumableDto(
                nameOf(item.Key),
                item.Sum(m => m.ChangeType == "Consume" ? m.Quantity : -m.Quantity)))
            .OrderBy(c => c.ItemName)
            .ToList();

    private static List<JobReusableDto> ReusablesOf(
        IEnumerable<CheckoutRecord> checkouts, Func<int, string> nameOf, Func<int?, string?> clientOf, DateTime now) =>
        checkouts.GroupBy(c => c.InventoryItemId)
            .Select(item => new JobReusableDto(
                nameOf(item.Key),
                item.OrderBy(c => c.CheckedOutAt)
                    .Select(c => new JobCheckoutDto(c.CheckedOutBy, c.Quantity, c.CheckedOutAt, c.CheckedInAt,
                        (c.CheckedInAt ?? now) - c.CheckedOutAt, CheckoutStanding.Of(c), clientOf(c.ClientId)))
                    .ToList()))
            .OrderBy(r => r.ItemName)
            .ToList();
}
