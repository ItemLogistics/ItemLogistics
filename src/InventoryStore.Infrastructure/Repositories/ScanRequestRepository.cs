using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class ScanRequestRepository : IScanRequestRepository
{
    private readonly AppDbContext _context;

    public ScanRequestRepository(AppDbContext context) => _context = context;

    public Task<ScanRequest?> GetAsync(int userId, string requestId) =>
        _context.ScanRequests.AsNoTracking().FirstOrDefaultAsync(r => r.UserId == userId && r.RequestId == requestId);

    public async Task CreateAsync(ScanRequest request)
    {
        _context.ScanRequests.Add(request);
        await _context.SaveChangesAsync();
    }

    public Task<int> DeleteOlderThanAsync(DateTime before) =>
        _context.ScanRequests.Where(r => r.CreatedAt < before).ExecuteDeleteAsync();
}
