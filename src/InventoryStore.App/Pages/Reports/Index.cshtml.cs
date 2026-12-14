using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Reports;

// Staff are scoped to the Terminal and have no reports access.
[Authorize(Roles = "Admin,Manager,Viewer")]
public class IndexModel : PageModel
{
    private readonly IReportService _reportService;
    private readonly IInventoryService _inventoryService;
    private readonly InventoryStore.App.Modules.IModuleRegistry _modules;
    private readonly ISettingsService _settings;
    private readonly IKitService _kitService;
    private readonly IAppTimeZone _clock;
    private readonly IJobReportService _jobReport;

    public string Tab { get; private set; } = "stock";
    public bool CostEnabled { get; private set; }
    public bool ForecastEnabled { get; private set; }
    public bool KitsEnabled { get; private set; }
    public bool ReconcileEnabled { get; private set; }
    public bool MaintenanceEnabled { get; private set; }
    public bool JobsEnabled { get; private set; }
    public IReadOnlyList<JobSummaryDto> Jobs { get; private set; } = [];
    public JobReportFilter JobFilter { get; private set; } = new();
    public MaintenanceReportDto? MaintenanceReport { get; private set; }
    public IReadOnlyList<KitReconcileDto> PendingReconciliations { get; private set; } = [];

    public StockReportDto?        StockReport     { get; private set; }
    public CheckedOutReportDto?   CheckedOut      { get; private set; }
    public LostItemsReportDto?    LostItems       { get; private set; }
    public TakeInventoryReportDto? TakeInventory  { get; private set; }
    public IncompleteKitsReportDto? IncompleteKits { get; private set; }
    public IEnumerable<ActivityLogDto> ActivityLogs { get; private set; } = [];
    public IEnumerable<InventoryItemDto> BarcodeItems { get; private set; } = [];
    public int ItemsWithoutSku { get; private set; }

    public DateTime? ActivityFrom { get; private set; }
    public DateTime? ActivityTo   { get; private set; }

    /// <summary>The Lost Items tab shows what was written off instead, in the period From to To.</summary>
    public bool WrittenOff { get; private set; }
    public DateTime? WrittenOffFrom { get; private set; }
    public DateTime? WrittenOffTo   { get; private set; }

    public IndexModel(IReportService reportService, IInventoryService inventoryService,
        InventoryStore.App.Modules.IModuleRegistry modules, ISettingsService settings,
        IKitService kitService, IAppTimeZone clock, IJobReportService jobReport)
    {
        _reportService    = reportService;
        _inventoryService = inventoryService;
        _modules          = modules;
        _settings         = settings;
        _kitService       = kitService;
        _clock            = clock;
        _jobReport        = jobReport;
    }

    public async Task<IActionResult> OnGetExportCsvAsync()
    {
        var csv = await _inventoryService.ExportToCsvAsync();
        var bytes = System.Text.Encoding.UTF8.GetBytes(csv);
        var filename = $"inventory-{DateTime.UtcNow:yyyy-MM-dd}.csv";
        return File(bytes, "text/csv", filename);
    }

    public async Task<IActionResult> OnGetExportJobsCsvAsync()
    {
        if (!await _modules.IsEnabledAsync("jobs")) return NotFound();
        var csv = InventoryStore.Application.Services.JobReportCsv.Write(await LoadJobsAsync());
        var bytes = System.Text.Encoding.UTF8.GetBytes(csv);
        return File(bytes, "text/csv", $"jobs-{_clock.Today():yyyy-MM-dd}.csv");
    }

    // The address holds the filter, so the page, the print and the export show the same.
    private Task<IReadOnlyList<JobSummaryDto>> LoadJobsAsync()
    {
        string? Text(string name) => Request.Query[name].ToString().Trim() is { Length: > 0 } text ? text : null;
        var show = Enum.TryParse<JobLines>(Request.Query["show"], ignoreCase: true, out var lines) && Enum.IsDefined(lines) ? lines : JobLines.All;
        JobFilter = new JobReportFilter(Text("client"), Text("job"), Text("item"), show);
        return _jobReport.GetAsync(JobFilter);
    }

    public async Task<IActionResult> OnGetExportLostCsvAsync()
    {
        var csv = InventoryStore.Application.Services.LostReportCsv.Write((await LoadLostAsync()).Items);
        var bytes = System.Text.Encoding.UTF8.GetBytes(csv);
        return File(bytes, "text/csv", $"{(WrittenOff ? "written-off" : "lost")}-{_clock.Today():yyyy-MM-dd}.csv");
    }

    private async Task<LostItemsReportDto> LoadLostAsync()
    {
        WrittenOff = Request.Query["show"] == "writtenoff";
        if (!WrittenOff) return await _reportService.GetLostItemsReportAsync();

        WrittenOffFrom = DateInput.Parse(Request.Query["from"])?.ToDateTime(TimeOnly.MinValue);
        WrittenOffTo   = DateInput.Parse(Request.Query["to"])?.ToDateTime(TimeOnly.MinValue);
        return await _reportService.GetWrittenOffReportAsync(WrittenOffFrom, WrittenOffTo);
    }

    public IEnumerable<InventoryItemDto> ExpiredItems  { get; private set; } = [];
    public IEnumerable<InventoryItemDto> ExpiringItems { get; private set; } = [];

    public async Task OnGetAsync(string tab = "stock")
    {
        Tab = tab;
        CostEnabled     = await _modules.IsEnabledAsync("cost");
        ForecastEnabled = await _modules.IsEnabledAsync("forecast");
        KitsEnabled     = await _modules.IsEnabledAsync("kits");
        ReconcileEnabled = KitsEnabled && await _settings.GetAsync("module.kits.reconcile") == "true";
        MaintenanceEnabled = await _modules.IsEnabledAsync("maintenance");
        JobsEnabled = await _modules.IsEnabledAsync("jobs");
        if (tab == "jobs" && !JobsEnabled) { Tab = tab = "stock"; }
        // Don't serve the kit report when the module is off - fall back to the default tab.
        if (tab == "kits" && !KitsEnabled) { Tab = tab = "stock"; }
        if (tab == "reconcile" && !ReconcileEnabled) { Tab = tab = "stock"; }
        if (tab == "maintenance" && !MaintenanceEnabled) { Tab = tab = "stock"; }
        switch (tab)
        {
            case "checkout":
                CheckedOut = await _reportService.GetCheckedOutReportAsync();
                break;
            case "lost":
                LostItems = await LoadLostAsync();
                break;
            case "inventory":
                TakeInventory = await _reportService.GetTakeInventoryReportAsync();
                break;
            case "kits":
                IncompleteKits = await _reportService.GetIncompleteKitsReportAsync();
                break;
            case "reconcile":
                PendingReconciliations = await _kitService.GetPendingReconciliationsAsync();
                break;
            case "jobs":
                Jobs = await LoadJobsAsync();
                break;
            case "maintenance":
                MaintenanceReport = await _reportService.GetMaintenanceDueReportAsync();
                break;
            case "expiry":
                var allItems  = await _inventoryService.GetAllItemsAsync();
                var today     = _clock.Today();
                ExpiredItems  = allItems.Where(i => i.ExpiryDate.HasValue && i.ExpiryDate.Value < today)
                                        .OrderBy(i => i.ExpiryDate).ToList();
                ExpiringItems = allItems.Where(i => i.ExpiryDate.HasValue && i.ExpiryDate.Value >= today
                                                 && i.ExpiryDate.Value.DayNumber - today.DayNumber <= 90)
                                        .OrderBy(i => i.ExpiryDate).ToList();
                break;
            case "barcodes":
                StockReport = await _reportService.GetStockReportAsync();
                BarcodeItems = StockReport.AllItems.Where(i => !string.IsNullOrWhiteSpace(i.SKU)).ToList();
                ItemsWithoutSku = StockReport.AllItems.Count() - BarcodeItems.Count();
                break;
            case "activity":
                if (DateInput.Parse(Request.Query["from"])?.ToDateTime(TimeOnly.MinValue) is { } fromLocal)
                    ActivityFrom = fromLocal;
                if (DateInput.Parse(Request.Query["to"])?.ToDateTime(TimeOnly.MinValue) is { } toLocal)
                    ActivityTo = toLocal;
                ActivityLogs = await _reportService.GetActivityReportAsync(ActivityFrom, ActivityTo);
                break;
            default:
                StockReport = await _reportService.GetStockReportAsync();
                break;
        }
    }
}
