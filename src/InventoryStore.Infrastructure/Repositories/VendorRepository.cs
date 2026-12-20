using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

// The reads of the maintenance and report services. The vendors API, which writes them, is Node's since #65 step 7e.
public class VendorRepository : IVendorRepository
{
    private readonly AppDbContext _context;

    public VendorRepository(AppDbContext context) => _context = context;

    public async Task<IEnumerable<Vendor>> GetAllAsync()
        => await _context.Vendors.OrderBy(v => v.Name).ToListAsync();

    public async Task<Vendor?> GetByIdAsync(int id)
        => await _context.Vendors.FindAsync(id);
}
