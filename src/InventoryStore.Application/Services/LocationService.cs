using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class LocationService : ILocationService
{
    private readonly ILocationRepository _locations;
    private readonly IInventoryRepository _inventory;
    private readonly IActivityLogRepository _activity;
    private readonly IStockTransaction _stock;

    public LocationService(ILocationRepository locations, IInventoryRepository inventory, IActivityLogRepository activity, IStockTransaction stock)
    {
        _locations = locations;
        _inventory = inventory;
        _activity  = activity;
        _stock     = stock;
    }

    public async Task<IReadOnlyList<LocationSummaryDto>> GetAllAsync()
    {
        var counts = (await _inventory.GetAllLocationsAsync()).ToDictionary(l => l.Location, l => l.Count);
        return (await _locations.GetAllAsync())
            .OrderBy(l => l.Name, StringComparer.CurrentCultureIgnoreCase)
            .Select(l => new LocationSummaryDto(l.Id, l.Name, counts.GetValueOrDefault(l.Name)))
            .ToList();
    }

    public Task CreateAsync(string name, int userId, string username) => _stock.RunAsync(async () =>
    {
        name = Required(name);
        if (SameName(await _locations.GetAllAsync(), name) is { } existing)
            throw new InvalidOperationException(T("Location '{0}' already exists.", existing.Name));

        await _locations.CreateAsync(new Location { Name = name });
        await LogAsync("LocationCreated", $"Location '{name}' created", userId, username);
    });

    public Task RenameAsync(int id, string name, int? mergeInto, int userId, string username) => _stock.RunAsync(async () =>
    {
        name = Required(name);
        var location = await GetAsync(id);
        var from = location.Name;
        if (from == name) return;

        // Only upper and lower case changed: the location itself does not count as another one
        var target = SameName((await _locations.GetAllAsync()).Where(l => l.Id != id), name);
        if (target?.Id != mergeInto)
            throw new InvalidOperationException(target is null
                ? T("This location no longer exists.")
                : T("Location '{0}' already exists.", target.Name));

        await _inventory.BulkUpdateLocationAsync(from, target?.Name ?? name);
        if (target is null)
        {
            location.Name = name;
            await _locations.UpdateAsync(location);
            await LogAsync("LocationRenamed", $"Location '{from}' renamed to '{name}'", userId, username);
        }
        else
        {
            await _locations.DeleteAsync(location);
            await LogAsync("LocationMerged", $"Location '{from}' merged into '{target.Name}'", userId, username);
        }
    });

    public Task DeleteAsync(int id, int expectedItems, int userId, string username) => _stock.RunAsync(async () =>
    {
        var location = await GetAsync(id);
        var name = location.Name;

        var items = (await _inventory.GetAllAsync()).Where(i => i.Location == name).ToList();
        var needLocation = items
            .Where(i => i is not KitItem
                     && (i.LocationRequired || i.Category?.LocationRequired == true))
            .Select(i => T("'{0}'", i.Name))
            .ToList();
        if (needLocation.Count > 0)
            throw new InvalidOperationException(
                needLocation.Count > 5
                    ? T("Location '{0}' was not removed. These items need one: {1} and {2} more.",
                        name, string.Join(", ", needLocation.Take(5)), needLocation.Count - 5)
                    : T("Location '{0}' was not removed. These items need one: {1}.", name, string.Join(", ", needLocation)));

        if (items.Count != expectedItems)
            throw new InvalidOperationException(T("Location '{0}' was not removed. The number of its items has changed in the meantime.", name));

        await _inventory.BulkUpdateLocationAsync(name, null);
        await _locations.DeleteAsync(location);
        await LogAsync("LocationDeleted", $"Location '{name}' deleted", userId, username);
    });

    public async Task<string> FindOrCreateAsync(string name)
    {
        name = Required(name);
        // The exact spelling comes first
        if (await _locations.GetByNameAsync(name) is not null) return name;

        _spellings ??= await SpellingsAsync();
        if (_spellings.TryGetValue(name, out var known) && await _locations.GetByNameAsync(known) is null)
            (_spellings = await SpellingsAsync()).TryGetValue(name, out known);
        if (known is not null) return known;

        await _locations.CreateAsync(new Location { Name = name });
        _spellings.Add(name);
        return name;
    }

    // Read only once per request, because an import can ask for thousands of names
    private HashSet<string>? _spellings;

    private async Task<HashSet<string>> SpellingsAsync() =>
        (await _locations.GetAllAsync()).Select(l => l.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);

    // Compared here, because SQLite ignores the case only for the letters A to Z
    private static Location? SameName(IEnumerable<Location> locations, string name)
    {
        var same = locations.Where(l => string.Equals(l.Name, name, StringComparison.OrdinalIgnoreCase)).ToList();
        return same.FirstOrDefault(l => l.Name == name) ?? same.FirstOrDefault();
    }

    private async Task<Location> GetAsync(int id) =>
        await _locations.GetByIdAsync(id) ?? throw new KeyNotFoundException(T("This location no longer exists."));

    private static string Required(string? name) =>
        string.IsNullOrWhiteSpace(name) ? throw new InvalidOperationException(T("Enter a name for the location.")) : name.Trim();

    private Task LogAsync(string action, string details, int userId, string username) =>
        _activity.CreateAsync(new ActivityLog { UserId = userId, Username = username, Action = action, Details = details });
}
