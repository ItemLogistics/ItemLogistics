using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;

namespace InventoryStore.Domain.Interfaces.Repositories;

public interface INumberTemplateRepository
{
    Task<IReadOnlyList<NumberTemplate>> GetAllAsync();
    Task<NumberTemplate?> GetByIdAsync(int id);
    Task<NumberTemplate> CreateAsync(NumberTemplate template);
    Task UpdateAsync(NumberTemplate template);
    // The categories that used it keep their items, and lose only the template
    Task DeleteAsync(NumberTemplate template);
    Task SetCategoryTemplateAsync(int categoryId, int? templateId);
    // Those of the numbers that a customer or an item already has (a scanned code can mean both), ignoring the case
    Task<IReadOnlySet<string>> NumbersInUseAsync(IReadOnlyCollection<string> numbers);
}
