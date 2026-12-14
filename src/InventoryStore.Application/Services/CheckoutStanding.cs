using InventoryStore.Application.DTOs;
using InventoryStore.Domain.Entities;

namespace InventoryStore.Application.Services;

public static class CheckoutStanding
{
    public static string Of(CheckoutRecord checkout) =>
        checkout.WrittenOffAt.HasValue ? "Written off" : checkout.IsLost ? "Lost" : checkout.IsCheckedIn ? "Returned" : "Checked out";

    public static string Of(CheckoutState state) => state switch
    {
        CheckoutState.Out        => "Checked out",
        CheckoutState.Returned   => "Returned",
        CheckoutState.Lost       => "Lost",
        CheckoutState.WrittenOff => "Written off",
        CheckoutState.Used       => "Used",
        _ => throw new ArgumentOutOfRangeException(nameof(state), state, null)
    };
}
