using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface ISafetyDataSheetRepository
{
    Task<IEnumerable<SafetyDataSheet>> GetAllAsync();
}
