namespace InventoryStore.Application.DTOs;

public enum CheckoutState { Out, Returned, Lost, WrittenOff, Used, All }

/// <summary>
/// Which checkouts a list shows. The days apply to the end of a checkout, so what is still out is always shown.
/// WithUsed adds the consumables that were used for the client, they are not part of the list of all checkouts.
/// </summary>
public record CheckoutFilter(CheckoutState Show = CheckoutState.Out, int? ClientId = null, string? Text = null,
    DateTime? FromDay = null, DateTime? ToDay = null, bool OnlyOverdue = false, bool WithUsed = false);

public record CheckoutRow(
    int Id,
    int InventoryItemId,
    string ItemName,
    string? ItemLocation,
    string? SKU,
    string? KitName,
    string CheckedOutBy,
    int? ClientId,
    string? ClientName,
    int Quantity,
    DateTime CheckedOutAt,
    DateTime? CheckedInAt,
    DateTime? WrittenOffAt,
    string? WrittenOffBy,
    string? JobNumber,
    string? Notes,
    string Standing,
    int DaysOut)
{
    public const int OverdueDays = 7;

    // When it came back, was marked lost or written off
    public DateTime? EndedAt => WrittenOffAt ?? CheckedInAt;
    public bool IsOverdue => EndedAt is null && DaysOut > OverdueDays;
}
