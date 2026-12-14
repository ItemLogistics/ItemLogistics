using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface IScanService
{
    Task<ScanResultDto> FindAsync(string code);
}
