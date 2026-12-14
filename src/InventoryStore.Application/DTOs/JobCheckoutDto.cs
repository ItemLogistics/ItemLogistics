namespace InventoryStore.Application.DTOs;

// EndedAt is when the item came back or was marked lost, and is null while it is still out.
// Who is the name that was typed in, Client the one that was picked.
public record JobCheckoutDto(
    string Who, int Quantity, DateTime CheckedOutAt, DateTime? EndedAt, TimeSpan Duration, string Standing,
    string? Client = null);
