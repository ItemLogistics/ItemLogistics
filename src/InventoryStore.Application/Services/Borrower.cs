using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

internal static class Borrower
{
    /// <summary>
    /// A customer number scanned into the name field stands for its client, also if the button was pressed before the
    /// page had looked it up.
    /// </summary>
    internal static async Task<(int? ClientId, string Name)> FindAsync(IClientRepository clients, int? clientId, string? name)
    {
        if (clientId is null && !string.IsNullOrWhiteSpace(name) && await clients.GetByNumberAsync(name) is { } client)
            return (client.Id, client.DisplayName);
        return (clientId, name ?? "");
    }
}
