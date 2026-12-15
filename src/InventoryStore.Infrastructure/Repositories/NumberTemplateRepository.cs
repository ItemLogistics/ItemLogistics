using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Infrastructure.Repositories;

public class NumberTemplateRepository : INumberTemplateRepository
{
    private readonly AppDbContext _context;

    public NumberTemplateRepository(AppDbContext context) => _context = context;

    public async Task<IReadOnlyList<NumberTemplate>> GetAllAsync() =>
        await _context.NumberTemplates.OrderBy(t => t.Kind).ThenBy(t => t.Id).ToListAsync();

    public Task<NumberTemplate?> GetByIdAsync(int id) => _context.NumberTemplates.FirstOrDefaultAsync(t => t.Id == id);

    public async Task<NumberTemplate> CreateAsync(NumberTemplate template)
    {
        _context.NumberTemplates.Add(template);
        await _context.SaveChangesAsync();
        return template;
    }

    public async Task UpdateAsync(NumberTemplate template)
    {
        _context.NumberTemplates.Update(template);
        await _context.SaveChangesAsync();
    }

    public async Task DeleteAsync(NumberTemplate template)
    {
        await _context.Categories.Where(c => c.NumberTemplateId == template.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(c => c.NumberTemplateId, (int?)null));
        _context.NumberTemplates.Remove(template);
        await _context.SaveChangesAsync();
    }

    public async Task SetCategoryTemplateAsync(int categoryId, int? templateId) =>
        await _context.Categories.Where(c => c.Id == categoryId)
            .ExecuteUpdateAsync(set => set.SetProperty(c => c.NumberTemplateId, templateId));

    public async Task<IReadOnlySet<string>> NumbersInUseAsync(IReadOnlyCollection<string> numbers)
    {
        if (numbers.Count == 0) return new HashSet<string>();
        // NOCASE ignores only the letters A to Z, and is what the indexes are sorted by. Other letters are rare
        // in a template, and then every number is compared here.
        var asked = numbers.All(n => n.All(char.IsAscii)) ? numbers.ToList() : null;
        var clients = _context.Clients.Where(c => c.Number != null);
        var items = _context.InventoryItems.Where(i => i.SKU != null);
        if (asked is not null)
        {
            clients = clients.Where(c => asked.Contains(EF.Functions.Collate(c.Number!, "NOCASE")));
            items = items.Where(i => asked.Contains(EF.Functions.Collate(i.SKU!, "NOCASE")));
        }
        var found = new HashSet<string>(
            (await clients.Select(c => c.Number!).ToListAsync()).Concat(await items.Select(i => i.SKU!).ToListAsync()),
            StringComparer.OrdinalIgnoreCase);
        return numbers.Where(found.Contains).ToHashSet(StringComparer.OrdinalIgnoreCase);
    }
}
