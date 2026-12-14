using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface ILocationService
{
    Task<IReadOnlyList<LocationSummaryDto>> GetAllAsync();
    Task CreateAsync(string name, int userId, string username);
    /// <param name="mergeInto">The location that already has the new name, if the user agreed to merge both.</param>
    Task RenameAsync(int id, string name, int? mergeInto, int userId, string username);
    /// <param name="expectedItems">How many items the person was told will lose their location. Refused if that is no longer true.</param>
    Task DeleteAsync(int id, int expectedItems, int userId, string username);

    /// <summary>The name of the location as it is already written, or a new location. Only inside a stock transaction.</summary>
    Task<string> FindOrCreateAsync(string name);
}
