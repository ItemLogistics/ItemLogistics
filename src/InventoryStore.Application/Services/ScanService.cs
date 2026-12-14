using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class ScanService : IScanService
{
    private readonly IInventoryRepository _inventory;
    private readonly ILocationRepository _locations;

    public ScanService(IInventoryRepository inventory, ILocationRepository locations)
    {
        _inventory = inventory;
        _locations = locations;
    }

    public async Task<ScanResultDto> FindAsync(string code)
    {
        code = code.Trim();
        var items = (await _inventory.GetBySkuAsync(code)).Select(InventoryService.MapToDto).ToList();

        if (LocationLabel.IdOf(code) is not { } id) return new ScanResultDto(null, false, items);
        if (await _locations.GetByIdAsync(id) is not { } location) return new ScanResultDto(null, true, items);

        var contents = (await _inventory.GetAllAsync()).Where(i => i.Location == location.Name).Select(InventoryService.MapToDto).ToList();
        return new ScanResultDto(new ScannedLocationDto(location.Id, location.Name, contents), false, items);
    }
}
