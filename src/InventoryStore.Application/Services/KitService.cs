using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

// Whole-kit operations: editing a kit's contents and acting on the kit as a unit
// (checkout / check-in / reconcile / lost). Reuses the same stock primitives the
// per-item CheckoutService uses, applied across every member in one go.
public class KitService : IKitService
{
    private readonly IInventoryRepository _inventoryRepo;
    private readonly IKitRepository _kitRepo;
    private readonly ICheckoutRepository _checkoutRepo;
    private readonly IActivityLogRepository _activityRepo;
    private readonly IStockMovementRepository _stockMovementRepo;
    private readonly INtfyService _ntfy;
    private readonly IWebhookService _webhooks;
    private readonly IStockTransaction _stock;
    private readonly IClientRepository _clients;

    public KitService(
        IInventoryRepository inventoryRepo,
        IKitRepository kitRepo,
        ICheckoutRepository checkoutRepo,
        IActivityLogRepository activityRepo,
        IStockMovementRepository stockMovementRepo,
        INtfyService ntfy,
        IWebhookService webhooks,
        IStockTransaction stock,
        IClientRepository clients)
    {
        _inventoryRepo     = inventoryRepo;
        _kitRepo           = kitRepo;
        _checkoutRepo      = checkoutRepo;
        _activityRepo      = activityRepo;
        _stockMovementRepo = stockMovementRepo;
        _ntfy              = ntfy;
        _webhooks          = webhooks;
        _stock             = stock;
        _clients           = clients;
    }

    // Takes the payload as it is now, not as it is when the message goes out.
    private void Webhook(string eventName, object payload) =>
        _stock.AfterCommit(() => _webhooks.DispatchAsync(eventName, payload));

    private async Task<KitItem> GetKitAsync(int id)
    {
        var item = await _inventoryRepo.GetByIdAsync(id)
            ?? throw new KeyNotFoundException(T("Kit not found."));
        if (item is not KitItem kit)
            throw new InvalidOperationException(T("This item is not a kit."));
        return kit;
    }

    // ── Editing kit contents ──────────────────────────────────────────
    public Task LinkComponentAsync(LinkKitComponentDto dto, int userId, string username) => _stock.RunAsync(async () =>
    {
        var kit = await GetKitAsync(dto.KitItemId);

        if (dto.ComponentItemId == dto.KitItemId)
            throw new InvalidOperationException(T("A kit cannot contain itself."));

        var component = await _inventoryRepo.GetByIdAsync(dto.ComponentItemId)
            ?? throw new KeyNotFoundException(T("Component item not found."));
        if (component is KitItem)
            throw new InvalidOperationException(T("A kit cannot contain another kit."));

        var qty = Math.Max(1, dto.Quantity);

        var existing = await _kitRepo.GetComponentAsync(dto.KitItemId, dto.ComponentItemId);
        if (existing is null)
        {
            await _kitRepo.AddComponentAsync(new KitComponent
            {
                KitItemId = dto.KitItemId, ComponentItemId = dto.ComponentItemId, Quantity = qty
            });
        }
        else
        {
            existing.Quantity = qty;
            await _kitRepo.UpdateComponentAsync(existing);
        }

        await LogAsync(userId, username, "KitComponentLinked", kit.Id,
            $"Linked {qty}x '{component.Name}' to kit '{kit.Name}'");
    });

    public Task UnlinkComponentAsync(int kitItemId, int componentItemId, int userId, string username) => _stock.RunAsync(async () =>
    {
        var kit = await GetKitAsync(kitItemId);
        var component = await _inventoryRepo.GetByIdAsync(componentItemId);
        await _kitRepo.RemoveComponentAsync(kitItemId, componentItemId);
        await LogAsync(userId, username, "KitComponentUnlinked", kit.Id,
            $"Removed '{component?.Name ?? componentItemId.ToString()}' from kit '{kit.Name}'");
    });

    public Task SetComponentQuantityAsync(int kitItemId, int componentItemId, int quantity, int userId, string username) => _stock.RunAsync(async () =>
    {
        var kit = await GetKitAsync(kitItemId);
        var existing = await _kitRepo.GetComponentAsync(kitItemId, componentItemId)
            ?? throw new KeyNotFoundException(T("That item is not part of this kit."));
        existing.Quantity = Math.Max(1, quantity);
        await _kitRepo.UpdateComponentAsync(existing);
        await LogAsync(userId, username, "KitComponentQuantity", kit.Id,
            $"Set '{existing.ComponentItem?.Name ?? componentItemId.ToString()}' to {existing.Quantity} per kit in '{kit.Name}'");
    });

    // ── Whole-kit actions ─────────────────────────────────────────────
    public Task<KitActionResultDto> CheckOutKitAsync(KitActionDto dto, int userId, string username) => _stock.RunAsync(async () =>
    {
        StockQuantity.EnsurePositive(dto.Quantity);

        var kit = await GetKitAsync(dto.KitItemId);
        if (kit.Components.Count == 0)
            throw new InvalidOperationException(T("This kit has no items. Add members before checking it out."));

        var qty = dto.Quantity;
        var members = kit.Components.ToList();

        var shortages = ComputeShortages(members, qty, consumablesOnly: false);
        if (shortages.Count > 0)
        {
            // Whole-only kit, or partials allowed but not yet confirmed → ask the UI.
            if (!kit.AllowPartial)
                return new KitActionResultDto(false, true, false, shortages);
            if (!dto.AllowPartialFallback)
                return new KitActionResultDto(false, true, true, shortages);
        }

        var (clientId, borrower) = await Borrower.FindAsync(_clients, dto.ClientId, dto.CheckedOutBy);
        var jobNumber = JobNumberFormat.Normalize(dto.JobNumber);
        var kitCheckout = await _kitRepo.CreateCheckoutAsync(new KitCheckout
        {
            KitItemId    = kit.Id,
            CheckedOutBy = borrower,
            Quantity     = qty,
            ClientId     = clientId,
            Notes        = dto.Notes,
            CheckedOutAt = DateTime.UtcNow,
            JobNumber    = jobNumber
        });

        foreach (var m in members)
        {
            var component = await _inventoryRepo.GetByIdAsync(m.ComponentItemId);
            if (component is null) continue;
            var actual = (int)Math.Min((long)m.Quantity * qty, component.AvailableQuantity);
            if (actual <= 0) continue;

            if (component is ReusableItem reusable)
            {
                await _checkoutRepo.CreateAsync(new CheckoutRecord
                {
                    InventoryItemId = component.Id,
                    CheckedOutBy    = borrower,
                    Quantity        = actual,
                    ClientId        = clientId,
                    Notes           = dto.Notes,
                    CheckedOutAt    = DateTime.UtcNow,
                    KitCheckoutId   = kitCheckout.Id,
                    JobNumber       = jobNumber
                });
                reusable.CheckedOutCount += actual;
                reusable.UpdatedAt        = DateTime.UtcNow;
                await _inventoryRepo.UpdateAsync(reusable);
            }
            else if (component is ConsumableItem consumable)
            {
                // A kit being checked out draws down its consumable members. We record how much
                // was allocated so the unused remainder can be returned when the kit is checked
                // back in and someone counts what was actually used.
                consumable.Quantity  = Math.Max(0, consumable.Quantity - actual);
                consumable.UpdatedAt = DateTime.UtcNow;
                await _inventoryRepo.UpdateAsync(consumable);
                await RecordConsumeAsync(consumable, actual, userId, username, $"Kit '{kit.Name}' checkout", kitCheckout);
                await _kitRepo.AddAllocationAsync(new KitConsumableAllocation
                {
                    KitCheckoutId     = kitCheckout.Id,
                    ConsumableItemId  = consumable.Id,
                    AllocatedQuantity = actual,
                    UsedQuantity      = actual
                });
            }
        }

        await LogAsync(userId, username, "KitCheckOut", kit.Id,
            $"'{borrower}' checked out {qty}x kit '{kit.Name}'" + JobNumberFormat.Suffix(jobNumber));
        _stock.AfterCommit(() => _ntfy.NotifyCheckoutAsync(kit.Name, borrower, null, qty));
        Webhook("kit.checkout",
            new { kit = new { id = kit.Id, name = kit.Name }, actor = username, checkedOutBy = borrower, quantity = qty });

        return new KitActionResultDto(true, false, kit.AllowPartial, Array.Empty<KitShortageDto>());
    });

    public Task CheckInKitAsync(int kitCheckoutId, IReadOnlyList<KitConsumableUsageDto>? usage,
        bool flagIfNotReconciled, int userId, string username) => _stock.RunAsync(async () =>
    {
        var kitCheckout = await _kitRepo.GetCheckoutAsync(kitCheckoutId)
            ?? throw new KeyNotFoundException(T("Kit checkout not found."));
        if (kitCheckout.IsLost)
            throw new InvalidOperationException(T("This kit was marked lost and cannot be checked in."));
        if (kitCheckout.IsCheckedIn)
            throw new InvalidOperationException(T("This kit is already checked in."));

        foreach (var record in kitCheckout.ComponentCheckouts)
        {
            if (record.CheckedInAt.HasValue || record.IsLost) continue;
            await ReturnReusableAsync(record, lost: false);
        }

        kitCheckout.CheckedInAt = DateTime.UtcNow;

        var hasAllocations = kitCheckout.ConsumableAllocations.Any(a => a.ReconciledAt == null);
        if (usage is not null)
            await ApplyReconciliationAsync(kitCheckout, usage, userId, username);
        else if (flagIfNotReconciled && hasAllocations)
            kitCheckout.NeedsReconciliation = true;

        await _kitRepo.UpdateCheckoutAsync(kitCheckout);

        var kit = await _inventoryRepo.GetByIdAsync(kitCheckout.KitItemId);
        await LogAsync(userId, username, "KitCheckIn", kitCheckout.KitItemId,
            $"'{kitCheckout.CheckedOutBy}' checked in kit '{kit?.Name ?? kitCheckout.KitItemId.ToString()}'");
        _stock.AfterCommit(() => _ntfy.NotifyCheckinAsync(kit?.Name ?? "Kit", kitCheckout.CheckedOutBy, kitCheckout.Quantity));
    });

    // ── Consumable reconciliation ──────────────────────────────────────
    public Task ReconcileKitAsync(int kitCheckoutId, IReadOnlyList<KitConsumableUsageDto> usage,
        int userId, string username) => _stock.RunAsync(async () =>
    {
        var kitCheckout = await _kitRepo.GetCheckoutAsync(kitCheckoutId)
            ?? throw new KeyNotFoundException(T("Kit checkout not found."));
        // Only a kit that came back can be counted, and only once: a lost kit keeps its consumables
        if (kitCheckout.IsLost)
            throw new InvalidOperationException(T("This kit was marked lost and cannot be reconciled."));
        if (!kitCheckout.IsCheckedIn)
            throw new InvalidOperationException(T("This kit is not checked in yet. Check it in before reconciling."));
        if (kitCheckout.ReconciledAt.HasValue)
            throw new InvalidOperationException(T("This kit is already reconciled."));
        await ApplyReconciliationAsync(kitCheckout, usage, userId, username);
        await _kitRepo.UpdateCheckoutAsync(kitCheckout);
    });

    public async Task<IReadOnlyList<KitReconcileDto>> GetPendingReconciliationsAsync()
    {
        var pending = await _kitRepo.GetPendingReconciliationsAsync();
        var result = new List<KitReconcileDto>();
        foreach (var k in pending)
        {
            var dto = await BuildReconcileDtoAsync(k);
            if (dto is not null) result.Add(dto);
        }
        return result;
    }

    public async Task<KitReconcileDto?> GetReconciliationAsync(int kitCheckoutId)
    {
        var kitCheckout = await _kitRepo.GetCheckoutAsync(kitCheckoutId);
        return kitCheckout is null ? null : await BuildReconcileDtoAsync(kitCheckout);
    }

    private async Task<KitReconcileDto?> BuildReconcileDtoAsync(KitCheckout kitCheckout)
    {
        var kit = await _inventoryRepo.GetByIdAsync(kitCheckout.KitItemId);
        var lines = new List<KitReconcileLineDto>();
        foreach (var a in kitCheckout.ConsumableAllocations.Where(a => a.ReconciledAt == null))
        {
            var item = await _inventoryRepo.GetByIdAsync(a.ConsumableItemId);
            lines.Add(new KitReconcileLineDto(a.ConsumableItemId,
                item?.Name ?? a.ConsumableItemId.ToString(), a.AllocatedQuantity));
        }
        return new KitReconcileDto(kitCheckout.Id, kitCheckout.KitItemId,
            kit?.Name ?? kitCheckout.KitItemId.ToString(), kitCheckout.CheckedOutBy,
            kitCheckout.CheckedOutAt, kitCheckout.CheckedInAt, lines);
    }

    // Returns the unused remainder of each consumable allocation to stock and clears the flag.
    // The caller persists the kit checkout afterwards.
    private async Task ApplyReconciliationAsync(KitCheckout kitCheckout,
        IReadOnlyList<KitConsumableUsageDto> usage, int userId, string username)
    {
        var allocs = kitCheckout.ConsumableAllocations.Where(a => a.ReconciledAt == null).ToList();
        if (allocs.Count > 0)
        {
            var usageMap = usage
                .GroupBy(u => u.ConsumableItemId)
                .ToDictionary(g => g.Key, g => g.Last().UsedQuantity);

            foreach (var a in allocs)
            {
                var used = usageMap.TryGetValue(a.ConsumableItemId, out var u)
                    ? Math.Clamp(u, 0, a.AllocatedQuantity)
                    : a.AllocatedQuantity; // no figure given for this line → treat as fully used
                a.UsedQuantity = used;
                a.ReconciledAt = DateTime.UtcNow;

                var returnQty = a.AllocatedQuantity - used;
                // It may have become a reusable item since the checkout, and the unused pieces still come back.
                if (returnQty > 0 && await _inventoryRepo.GetByIdAsync(a.ConsumableItemId) is { } item and not KitItem)
                {
                    item.Quantity += returnQty;
                    item.UpdatedAt = DateTime.UtcNow;
                    await _inventoryRepo.UpdateAsync(item);

                    // Older versions did not store the client of what went out, then it is missing here as well
                    var wentOut = (await _stockMovementRepo.GetByInventoryItemIdAsync(item.Id)).FirstOrDefault(m => m.KitCheckoutId == kitCheckout.Id);
                    await _stockMovementRepo.AddAsync(new StockMovement
                    {
                        InventoryItemId = item.Id, ChangeType = "Restock", Quantity = returnQty,
                        UserId = userId, Username = username,
                        Notes = "Kit reconcile: unused consumable returned", Timestamp = DateTime.UtcNow,
                        JobNumber = kitCheckout.JobNumber, ClientId = wentOut?.ClientId, UsedBy = wentOut?.UsedBy, KitCheckoutId = wentOut?.KitCheckoutId
                    });
                    Webhook("item.restocked",
                        new { item = new { id = item.Id, name = item.Name }, actor = username, quantity = returnQty });
                }

                await _kitRepo.UpdateAllocationAsync(a);
            }
        }

        kitCheckout.NeedsReconciliation = false;
        kitCheckout.ReconciledAt = DateTime.UtcNow;

        var kit = await _inventoryRepo.GetByIdAsync(kitCheckout.KitItemId);
        await LogAsync(userId, username, "KitReconcile", kitCheckout.KitItemId,
            $"Reconciled consumables for kit '{kit?.Name ?? kitCheckout.KitItemId.ToString()}' (checked out by '{kitCheckout.CheckedOutBy}')");
    }

    public Task MarkKitLostAsync(int kitCheckoutId, int userId, string username) => _stock.RunAsync(async () =>
    {
        var kitCheckout = await _kitRepo.GetCheckoutAsync(kitCheckoutId)
            ?? throw new KeyNotFoundException(T("Kit checkout not found."));
        if (kitCheckout.IsLost)
            throw new InvalidOperationException(T("This kit is already marked lost."));
        if (kitCheckout.IsCheckedIn)
            throw new InvalidOperationException(T("Cannot mark a returned kit as lost."));

        foreach (var record in kitCheckout.ComponentCheckouts)
        {
            if (record.CheckedInAt.HasValue || record.IsLost) continue;
            await ReturnReusableAsync(record, lost: true);
        }

        kitCheckout.IsLost      = true;
        kitCheckout.CheckedInAt = DateTime.UtcNow;
        await _kitRepo.UpdateCheckoutAsync(kitCheckout);

        var kit = await _inventoryRepo.GetByIdAsync(kitCheckout.KitItemId);
        await LogAsync(userId, username, "KitLost", kitCheckout.KitItemId,
            $"Kit '{kit?.Name ?? kitCheckout.KitItemId.ToString()}' (checked out by '{kitCheckout.CheckedOutBy}') marked as lost");
        _stock.AfterCommit(() => _ntfy.NotifyLostAsync(kit?.Name ?? "Kit", kitCheckout.CheckedOutBy, kitCheckout.Quantity));
    });

    // ── Helpers ────────────────────────────────────────────────────────

    // Members short of the requested quantity. When consumablesOnly is false, reusables are
    // measured by available-to-check-out; consumables by stock on hand.
    private static List<KitShortageDto> ComputeShortages(IEnumerable<KitComponent> members, int qty, bool consumablesOnly)
    {
        var list = new List<KitShortageDto>();
        foreach (var m in members)
        {
            if (m.ComponentItem is null) continue;
            if (consumablesOnly && m.ComponentItem is not ConsumableItem) continue;
            var required  = (int)Math.Min((long)m.Quantity * qty, int.MaxValue);
            var available = m.ComponentItem.AvailableQuantity;
            if (available < required)
            {
                var type = m.ComponentItem is ReusableItem ? ItemType.Reusable : ItemType.Consumable;
                list.Add(new KitShortageDto(m.ComponentItemId, m.ComponentItem.Name, type, required, available));
            }
        }
        return list;
    }

    // Returns a kit-member checkout record, either back to stock (lost: false) or to the lost pile.
    private async Task ReturnReusableAsync(CheckoutRecord record, bool lost)
    {
        record.CheckedInAt = DateTime.UtcNow;
        record.IsLost      = lost;
        await _checkoutRepo.UpdateAsync(record);

        if (await _inventoryRepo.GetByIdAsync(record.InventoryItemId) is ReusableItem reusable)
        {
            reusable.CheckedOutCount = Math.Max(0, reusable.CheckedOutCount - record.Quantity);
            if (lost) reusable.LostCount += record.Quantity;
            reusable.UpdatedAt = DateTime.UtcNow;
            await _inventoryRepo.UpdateAsync(reusable);
        }
    }

    private async Task RecordConsumeAsync(ConsumableItem consumable, int amount, int userId, string username, string note, KitCheckout kitCheckout)
    {
        await _stockMovementRepo.AddAsync(new StockMovement
        {
            InventoryItemId = consumable.Id, ChangeType = "Consume", Quantity = amount,
            UserId = userId, Username = username, Notes = note, Timestamp = DateTime.UtcNow,
            JobNumber = kitCheckout.JobNumber, ClientId = kitCheckout.ClientId, UsedBy = kitCheckout.CheckedOutBy, KitCheckoutId = kitCheckout.Id
        });
        Webhook("item.consumed",
            new { item = new { id = consumable.Id, name = consumable.Name }, actor = username, quantity = amount, notes = note });
        if (consumable.IsLowStock)
            _stock.AfterCommit(() => _ntfy.NotifyLowStockAsync(consumable.Id, consumable.Name, consumable.Quantity, consumable.MinimumQuantity));
    }

    private Task LogAsync(int userId, string username, string action, int kitId, string details) =>
        _activityRepo.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = action, EntityType = "InventoryItem", EntityId = kitId, Details = details
        });
}
