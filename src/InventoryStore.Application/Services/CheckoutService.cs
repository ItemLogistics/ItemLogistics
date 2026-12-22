using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class CheckoutService : ICheckoutService
{
    private readonly IInventoryRepository _inventoryRepo;
    private readonly ICheckoutRepository _checkoutRepo;
    private readonly IKitRepository _kitRepo;
    private readonly IMaintenanceRepository _maintenanceRepo;

    public CheckoutService(
        IInventoryRepository inventoryRepo,
        ICheckoutRepository checkoutRepo,
        IKitRepository kitRepo,
        IMaintenanceRepository maintenanceRepo)
    {
        _inventoryRepo     = inventoryRepo;
        _checkoutRepo      = checkoutRepo;
        _kitRepo           = kitRepo;
        _maintenanceRepo   = maintenanceRepo;
    }

    public async Task<ItemStatusDto> GetItemStatusAsync(int inventoryItemId)
    {
        var item = await _inventoryRepo.GetByIdAsync(inventoryItemId)
            ?? throw new KeyNotFoundException($"Item {inventoryItemId} not found.");
        return await BuildStatusDtoAsync(item);
    }

    private async Task<ItemStatusDto> BuildStatusDtoAsync(InventoryItem item)
    {
        IEnumerable<CheckoutRecord> active = [];
        IEnumerable<CheckoutRecord> lostRecords = [];
        if (item is ReusableItem)
        {
            active      = await _checkoutRepo.GetActiveByItemAsync(item.Id);
            lostRecords = await _checkoutRepo.GetLostByItemAsync(item.Id);
        }

        var (itemType, checkedOut, lost) = item switch
        {
            ReusableItem r  => (ItemType.Reusable,  r.CheckedOutCount, r.LostCount),
            KitItem         => (ItemType.Kit,        0,                 0),
            ConsumableItem  => (ItemType.Consumable, 0,                 0),
            _               => throw new InvalidOperationException($"Unknown item type: {item.GetType().Name}")
        };

        // Kit extras: member lines + buildable count, plus any kit checkouts currently out.
        var (allowPartial, buildable, components) = InventoryService.KitFields(item);
        IReadOnlyList<KitCheckoutDto>? activeKitCheckouts = null;
        if (item is KitItem)
        {
            activeKitCheckouts = (await _kitRepo.GetActiveByKitAsync(item.Id))
                .Select(k => new KitCheckoutDto(
                    k.Id, k.KitItemId, k.CheckedOutBy, k.Quantity,
                    k.CheckedOutAt, k.CheckedInAt, k.IsLost, k.Notes, k.ClientId, k.JobNumber))
                .ToList();
        }

        // Maintenance module: surface the next-due date and whether the item is currently out, so
        // every status consumer (view modal, scanner, terminal) can show due/overdue warnings.
        var schedule  = await _maintenanceRepo.GetScheduleAsync(item.Id);
        var openVisit = await _maintenanceRepo.GetOpenVisitAsync(item.Id);
        var outForMaint = item is ReusableItem rm ? rm.OutForMaintenanceCount : 0;

        return new ItemStatusDto(
            item.Id, item.Name, item.SKU, item.Location,
            itemType, item.Quantity, item.AvailableQuantity,
            checkedOut, lost, item.IsLowStock,
            item.MinimumQuantity, item.ScanWarning,
            active.Select(r => MapRecord(r, item.Name)),
            lostRecords.Select(r => MapRecord(r, item.Name)),
            item.ExpiryDate, item.Category?.Name, item.Category?.Color,
            item.Tags.OrderBy(t => t.Name).Select(t => new TagDto(t.Id, t.Name)).ToList(),
            item.SelectedMetadata?.ImageUrl, item.SelectedMetadata?.Brand, item.SelectedMetadata?.Category, item.SelectedMetadata?.Description,
            AllowPartial: allowPartial, BuildableQuantity: buildable, Components: components, ActiveKitCheckouts: activeKitCheckouts,
            OutForMaintenanceCount: outForMaint, NextMaintenanceDue: schedule?.NextDueDate, MaintenanceOut: openVisit is not null
        );
    }

    private static CheckoutRecordDto MapRecord(CheckoutRecord r, string itemName) => new(
        r.Id, r.InventoryItemId, itemName, r.CheckedOutBy,
        r.Quantity, r.CheckedOutAt, r.CheckedInAt, r.IsLost, r.Notes, r.ClientId, r.JobNumber,
        r.WrittenOffAt, r.WrittenOffBy
    );
}
