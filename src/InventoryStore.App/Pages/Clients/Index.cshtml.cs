using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Clients;

[Authorize]
public class IndexModel : PageModel
{
    private const long MaximumImportBytes = 2 * 1024 * 1024;

    private readonly IClientService _clientService;
    private readonly IClientImportService _clientImport;
    private readonly InternetSwitches _switches;
    private readonly INumberTemplateService _numbers;

    public IEnumerable<ClientDto> Clients { get; private set; } = [];
    public string? Query { get; private set; }
    public int? Open { get; private set; }
    public bool MapLinks { get; private set; }
    public bool CanManage => User.IsInRole("Admin") || User.IsInRole("Manager");
    // Number templates module: the import can give numbers from these
    public IReadOnlyList<NumberTemplateDto> NumberTemplates { get; private set; } = [];

    [TempData] public string? ImportSummary { get; set; }
    [TempData] public string? ImportProblems { get; set; }

    public IndexModel(IClientService clientService, IClientImportService clientImport, InternetSwitches switches, INumberTemplateService numbers)
    {
        _clientService = clientService;
        _clientImport = clientImport;
        _switches = switches;
        _numbers = numbers;
    }

    public async Task OnGetAsync(string? q, int? open)
    {
        Query = q;
        Open  = open;
        MapLinks = await _switches.IsOnAsync(InternetSwitches.Maps);
        if (CanManage && await _numbers.IsOnAsync())
            NumberTemplates = await _numbers.GetAllAsync(NumberKind.Client);
        Clients = string.IsNullOrWhiteSpace(q)
            ? await _clientService.GetAllAsync()
            : await _clientService.SearchAsync(q);
    }

    public async Task<IActionResult> OnPostImportCsvAsync(IFormFile? csvFile, bool giveNumbers = false, int? numberTemplateId = null)
    {
        if (!CanManage) return Forbid();

        if (csvFile is null || csvFile.Length == 0 || csvFile.Length > MaximumImportBytes)
        {
            ImportProblems = T("Choose a CSV file no larger than 2 MB.");
            return RedirectToPage();
        }

        using var reader = new StreamReader(csvFile.OpenReadStream());
        ClientImportResultDto result;
        try
        {
            result = await _clientImport.ImportAsync(reader, giveNumbers ? numberTemplateId : null);
        }
        catch (InvalidOperationException ex)
        {
            // Such as a number template deleted meanwhile. Nothing was imported.
            ImportProblems = ex.Message;
            return RedirectToPage();
        }

        ImportSummary = Tn(result.Imported,
            "{0} client imported, {1} skipped because the name is already on file.",
            "{0} clients imported, {1} skipped because the name is already on file.", result.Skipped);
        if (result.Errors.Count > 0)
            ImportProblems = Tn(result.Errors.Count, "{0} problem.", "{0} problems.") + " " + string.Join(" ", result.Errors.Take(5));
        return RedirectToPage();
    }
}
