using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class ScanService : IScanService
{
    private readonly IInventoryRepository _inventory;
    private readonly ILocationRepository _locations;
    private readonly IClientRepository _clients;

    public ScanService(IInventoryRepository inventory, ILocationRepository locations, IClientRepository clients)
    {
        _inventory = inventory;
        _locations = locations;
        _clients = clients;
    }

    public async Task<ScanResultDto> FindAsync(string code)
    {
        code = code.Trim();
        var items = (await _inventory.GetBySkuAsync(code)).Select(InventoryService.MapToDto).ToList();

        var client = await _clients.GetByNumberAsync(code) is { } c ? ClientService.Map(c) : null;

        if (LocationLabel.IdOf(code) is not { } id) return new ScanResultDto(null, false, items, client);
        if (await _locations.GetByIdAsync(id) is not { } location) return new ScanResultDto(null, true, items, client);

        var contents = (await _inventory.GetAllAsync()).Where(i => i.Location == location.Name).Select(InventoryService.MapToDto).ToList();
        return new ScanResultDto(new ScannedLocationDto(location.Id, location.Name, contents), false, items, client);
    }
}
