using InventoryStore.App.Extensions;
using InventoryStore.App.Infrastructure;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Inventory;

[Authorize]
public class IndexModel : PageModel
{
    private readonly IInventoryService _inventoryService;
    private readonly ILocationService _locations;
    private readonly ICategoryService _categoryService;
    private readonly ITagService _tagService;
    private readonly InventoryStore.App.Modules.IModuleRegistry _modules;
    private readonly InventoryStore.Domain.Interfaces.Repositories.ISafetyDataSheetRepository _sdsRepo;
    private readonly INumberTemplateService _numbers;

    public IEnumerable<InventoryItemDto> Items { get; private set; } = [];
    public IEnumerable<CategoryDto> Categories { get; private set; } = [];

    // SDS ("hazmat") module: GHS pictogram names per item id, for the list. Empty when disabled.
    public bool HazmatEnabled { get; private set; }
    // Kits & Bundles module: gates the "Kit" item type and all kit management UI.
    public bool KitsEnabled { get; private set; }
    // Online Product Lookup module: gates the lookup and Metadata buttons.
    public bool LookupEnabled { get; private set; }
    // Number templates module, with at least one template for items: the import can give numbers.
    public bool OwnNumbers { get; private set; }
    public IReadOnlyDictionary<int, List<string>> ItemPictograms { get; private set; } =
        new Dictionary<int, List<string>>();
    public string? Query { get; private set; }
    public int? Open { get; private set; }
    public int? CategoryFilter { get; private set; }
    public string? ImportResult { get; private set; }
    public int TotalCount { get; private set; }
    public bool IsFiltered => !string.IsNullOrWhiteSpace(Query) || CategoryFilter.HasValue;

    public IndexModel(IInventoryService inventoryService, ILocationService locations,
        ICategoryService categoryService, ITagService tagService,
        InventoryStore.App.Modules.IModuleRegistry modules,
        InventoryStore.Domain.Interfaces.Repositories.ISafetyDataSheetRepository sdsRepo,
        INumberTemplateService numbers)
    {
        _inventoryService = inventoryService;
        _locations        = locations;
        _categoryService  = categoryService;
        _tagService       = tagService;
        _modules          = modules;
        _sdsRepo          = sdsRepo;
        _numbers          = numbers;
    }

    public async Task OnGetAsync(string? q, int? open, int? category, string? importResult)
    {
        Query          = q;
        Open           = open;
        CategoryFilter = category;
        ImportResult   = importResult;
        Categories     = await _categoryService.GetAllAsync();

        var items = string.IsNullOrWhiteSpace(q)
            ? await _inventoryService.GetAllItemsAsync()
            : await _inventoryService.SearchItemsAsync(q);

        TotalCount = items.Count();

        Items = category.HasValue
            ? items.Where(i => i.CategoryId == category.Value)
            : items;

        KitsEnabled   = await _modules.IsEnabledAsync("kits");
        HazmatEnabled = await _modules.IsEnabledAsync("sds");
        LookupEnabled = await _modules.IsEnabledAsync("lookup");
        OwnNumbers    = CanWrite() && await _numbers.IsOnAsync() && (await _numbers.GetAllAsync(NumberKind.Item)).Count > 0;
        if (HazmatEnabled)
        {
            var ids = Items.Select(i => i.Id).ToHashSet();
            var pics = new Dictionary<int, List<string>>();
            foreach (var sds in await _sdsRepo.GetAllAsync())
            {
                if (!ids.Contains(sds.InventoryItemId)) continue;
                var names = InventoryStore.App.Modules.GhsPictograms.Split(sds.Pictograms).ToList();
                if (names.Count == 0) continue;
                if (!pics.TryGetValue(sds.InventoryItemId, out var list))
                    pics[sds.InventoryItemId] = list = new List<string>();
                foreach (var n in names)
                    if (!list.Contains(n, StringComparer.OrdinalIgnoreCase)) list.Add(n);
            }
            ItemPictograms = pics;
        }
    }

    public async Task<IActionResult> OnGetAddItemDataAsync()
    {
        var categories = (await _categoryService.GetAllAsync()).Select(c => new { c.Id, c.Name, c.Color, c.LocationRequired, c.NumberTemplateId });
        var locations  = (await _locations.GetAllAsync()).Select(l => l.Name);
        var tags       = (await _tagService.GetAllAsync()).Select(t => t.Name);
        return new JsonResult(new { categories, locations, tags }, AppJsonOptions.Web);
    }

    public async Task<IActionResult> OnGetEditItemDataAsync(int id)
    {
        var item = await _inventoryService.GetItemAsync(id);
        if (item is null) return new JsonResult(new { success = false, error = T("Item not found.") });
        var categories = (await _categoryService.GetAllAsync())
            .Select(c => new { c.Id, c.Name, c.Color, c.LocationRequired, c.NumberTemplateId });
        var locations = (await _locations.GetAllAsync())
            .Select(l => l.Name);
        var tags = (await _tagService.GetAllAsync()).Select(t => t.Name);
        return new JsonResult(new { success = true, item, categories, locations, tags }, AppJsonOptions.Web);
    }

    public async Task<IActionResult> OnPostImportCsvAsync(IFormFile? csvFile, bool giveNumbers = false)
    {
        if (!CanWrite()) return RedirectToPage();
        if (csvFile is null || csvFile.Length == 0)
            return RedirectToPage(new { importResult = "error:" + T("No file selected.") });

        var (uid, uname) = GetUser();
        await using var stream = csvFile.OpenReadStream();
        var (imported, failed, errors) = await _inventoryService.ImportFromCsvAsync(stream, uid, uname, giveNumbers);

        var msg = failed == 0
            ? "ok:" + Tn(imported, "{0} item imported successfully.", "{0} items imported successfully.")
            : "warn:" + T("{0} imported, {1} failed.", imported, failed) + " " + string.Join(" | ", errors.Take(5));
        return RedirectToPage(new { importResult = msg });
    }

    private (int userId, string username) GetUser() => User.GetIdentity();
    private bool CanWrite() => User.IsInRole("Admin") || User.IsInRole("Manager");
}
