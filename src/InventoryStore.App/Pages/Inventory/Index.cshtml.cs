using InventoryStore.App.Extensions;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Inventory;

// The import of the Inventory page. The page itself is Node's (#65 step 10h, server/src/modules/inventory): a GET or HEAD is
// forwarded, a POST comes here.
[Authorize]
public class IndexModel : PageModel
{
    private readonly IInventoryService _inventoryService;

    public IndexModel(IInventoryService inventoryService) => _inventoryService = inventoryService;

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
