using InventoryStore.Domain.Entities;

namespace InventoryStore.Application.Services;

public static class CheckoutStanding
{
    public static string Of(CheckoutRecord checkout) =>
        checkout.WrittenOffAt.HasValue ? "Written off" : checkout.IsLost ? "Lost" : checkout.IsCheckedIn ? "Returned" : "Checked out";
}
