using InventoryStore.Domain.Entities;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface IVendorRepository
{
    Task<Vendor?> GetByIdAsync(int id);
}
