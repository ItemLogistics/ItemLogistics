using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;

namespace InventoryStore.Infrastructure.Repositories;

// The read of the maintenance service. The vendors API, which writes them, is Node's since #65 step 7e.
public class VendorRepository : IVendorRepository
{
    private readonly AppDbContext _context;

    public VendorRepository(AppDbContext context) => _context = context;

    public async Task<Vendor?> GetByIdAsync(int id)
        => await _context.Vendors.FindAsync(id);
}
