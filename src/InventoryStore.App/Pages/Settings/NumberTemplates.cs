using InventoryStore.Application.DTOs;
using InventoryStore.Domain.Enums;
using Microsoft.AspNetCore.Mvc;

namespace InventoryStore.App.Pages.Settings;

// The tab "Number templates" and the template of a category. Managers may change them, as they may change categories.
public partial class IndexModel
{
    // Loaded on every tab, so the side menu shows the tab only when the module is on.
    public bool NumberTemplatesEnabled { get; private set; }
    public IReadOnlyList<NumberTemplateDto> NumberTemplates { get; private set; } = [];
    public IEnumerable<NumberTemplateDto> ItemTemplates => NumberTemplates.Where(t => t.Kind == NumberKind.Item);

    private async Task LoadNumberTemplatesAsync(string tab)
    {
        NumberTemplatesEnabled = await _numbers.IsOnAsync();
        if (!NumberTemplatesEnabled || !CanEditNumberTemplates) return;
        if (tab is "numbers" or "categories") NumberTemplates = await _numbers.GetAllAsync();
        if (tab == "numbers") Categories = await _categoryService.GetAllAsync();
    }

    private bool CanEditNumberTemplates => User.IsInRole("Admin") || User.IsInRole("Manager");

    public Task<IActionResult> OnPostAddNumberTemplateAsync(NumberKind kind, string? next) =>
        ChangeNumberTemplatesAsync(async () =>
        {
            var created = await _numbers.CreateAsync(kind, next);
            return T("The template {0} was added.", created.Next);
        });

    public Task<IActionResult> OnPostEditNumberTemplateAsync(int id, string? next) =>
        ChangeNumberTemplatesAsync(async () =>
        {
            await _numbers.UpdateAsync(id, next);
            return T("Template saved.");
        });

    public Task<IActionResult> OnPostDeleteNumberTemplateAsync(int id) =>
        ChangeNumberTemplatesAsync(async () =>
        {
            await _numbers.DeleteAsync(id);
            return T("Template deleted. The numbers already given stay.");
        });

    private async Task<IActionResult> ChangeNumberTemplatesAsync(Func<Task<string>> change)
    {
        if (!CanEditNumberTemplates) return Forbid();
        if (!await _numbers.IsOnAsync()) return NotFound();
        try { return RedirectWithMessage("numbers", success: await change()); }
        catch (InvalidOperationException ex) { return RedirectWithMessage("numbers", error: ex.Message); }
    }

    // Only a form that showed the choice sends it, so a category keeps its template when the module is off.
    private async Task SetCategoryTemplateAsync(int categoryId, int? templateId)
    {
        if (Request.Form.ContainsKey("numberTemplateId") && await _numbers.IsOnAsync())
            await _numbers.SetCategoryTemplateAsync(categoryId, templateId);
    }
}
