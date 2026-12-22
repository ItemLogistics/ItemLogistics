using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

public class SilentNtfyService : INtfyService
{
    public Task NotifyCheckoutAsync(string itemName, string checkedOutBy, string? clientName, int quantity) => Task.CompletedTask;
    public Task NotifyCheckinAsync(string itemName, string checkedInBy, int quantity) => Task.CompletedTask;
    public Task NotifyBatchAsync(IReadOnlyList<ItemPush> pushes) => Task.CompletedTask;
    public Task NotifyLostAsync(string itemName, string checkedOutBy, int quantity) => Task.CompletedTask;
    public Task NotifyLowStockAsync(int itemId, string itemName, int available, int minimum) => Task.CompletedTask;
}
