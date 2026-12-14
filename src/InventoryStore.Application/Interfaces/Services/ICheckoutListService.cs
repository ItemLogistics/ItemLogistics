using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface ICheckoutListService
{
    Task<IReadOnlyList<CheckoutRow>> GetAsync(CheckoutFilter filter);
}
