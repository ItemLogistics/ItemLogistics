using InventoryStore.Application.DTOs;
using InventoryStore.Domain.Enums;

namespace InventoryStore.Application.Interfaces.Services;

public interface INumberTemplateService
{
    // Whether the module is switched on. When it is off, no template gives a number.
    Task<bool> IsOnAsync();
    Task<IReadOnlyList<NumberTemplateDto>> GetAllAsync(NumberKind? kind = null);
    /// <param name="next">The next number, such as ABC-12</param>
    Task<NumberTemplateDto> CreateAsync(NumberKind kind, string? next);
    Task UpdateAsync(int id, string? next);
    // The numbers given stay, and the categories that used it lose only their template
    Task DeleteAsync(int id);
    Task SetCategoryTemplateAsync(int categoryId, int? templateId);

    /// <summary>
    /// The next free numbers of the template, and the template moves on. None without a template or when the module is off.
    /// Joins the stock transaction that saves the items, so a failed save leaves the template as it was.
    /// </summary>
    /// <param name="alsoInUse">Numbers that are not saved yet, such as the rows of an import</param>
    Task<IReadOnlyList<string>> TakeManyAsync(int? templateId, NumberKind kind, int count, IReadOnlyCollection<string> alsoInUse);
}
