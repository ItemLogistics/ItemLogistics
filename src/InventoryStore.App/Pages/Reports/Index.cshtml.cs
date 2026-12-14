using InventoryStore.App.Infrastructure;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using InventoryStore.Application.Services;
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
    private readonly ICheckoutListService _checkoutList;
    private readonly IClientService _clients;
    private readonly ILocationService _locations;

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
    public IReadOnlyList<CheckoutRow> Checkouts   { get; private set; } = [];
    public CheckoutFilter         CheckoutFilter  { get; private set; } = new();
    public IEnumerable<ClientDto> Clients         { get; private set; } = [];
    public LostItemsReportDto?    LostItems       { get; private set; }
    public TakeInventoryReportDto? TakeInventory  { get; private set; }
    public IncompleteKitsReportDto? IncompleteKits { get; private set; }
    public IEnumerable<ActivityLogDto> ActivityLogs { get; private set; } = [];
    public bool LocationLabels { get; private set; }
    public IReadOnlyList<BarcodeLabel> Labels { get; private set; } = [];
    public int ItemsWithoutSku { get; private set; }

    public DateTime? ActivityFrom { get; private set; }
    public DateTime? ActivityTo   { get; private set; }

    /// <summary>The Lost Items tab shows what was written off instead, in the period From to To.</summary>
    public bool WrittenOff { get; private set; }
    public DateTime? WrittenOffFrom { get; private set; }
    public DateTime? WrittenOffTo   { get; private set; }

    public IndexModel(IReportService reportService, IInventoryService inventoryService,
        InventoryStore.App.Modules.IModuleRegistry modules, ISettingsService settings,
        IKitService kitService, IAppTimeZone clock, IJobReportService jobReport,
        ICheckoutListService checkoutList, IClientService clients, ILocationService locations)
    {
        _reportService    = reportService;
        _inventoryService = inventoryService;
        _modules          = modules;
        _settings         = settings;
        _kitService       = kitService;
        _clock            = clock;
        _jobReport        = jobReport;
        _checkoutList     = checkoutList;
        _clients          = clients;
        _locations        = locations;
    }

    public async Task<IActionResult> OnGetExportCsvAsync()
    {
        var csv = await _inventoryService.ExportToCsvAsync();
        var filename = $"inventory-{DateTime.UtcNow:yyyy-MM-dd}.csv";
        return File(CsvDownload.Bytes(csv), CsvDownload.ContentType, filename);
    }

    public async Task<IActionResult> OnGetExportJobsCsvAsync()
    {
        if (!await _modules.IsEnabledAsync("jobs")) return NotFound();
        var csv = InventoryStore.Application.Services.JobReportCsv.Write(await LoadJobsAsync());
        return File(CsvDownload.Bytes(csv), CsvDownload.ContentType, $"jobs-{_clock.Today():yyyy-MM-dd}.csv");
    }

    // The address holds the filter, so the page, the print and the export show the same.
    private Task<IReadOnlyList<JobSummaryDto>> LoadJobsAsync()
    {
        JobFilter = new JobReportFilter(QueryText("client"), QueryText("job"), QueryText("item"), QueryChoice(JobLines.All));
        return _jobReport.GetAsync(JobFilter);
    }

    public async Task<IActionResult> OnGetExportCheckoutsCsvAsync()
    {
        var csv = CheckoutListCsv.Write(await LoadCheckoutsAsync());
        return File(CsvDownload.Bytes(csv), CsvDownload.ContentType, $"checkouts-{_clock.Today():yyyy-MM-dd}.csv");
    }

    private Task<IReadOnlyList<CheckoutRow>> LoadCheckoutsAsync()
    {
        var show   = QueryChoice(CheckoutState.Out);
        if (show == CheckoutState.Used) show = CheckoutState.Out;
        var client = int.TryParse(Request.Query["client"], out var id) ? id : (int?)null;
        CheckoutFilter = show == CheckoutState.Out
            ? new CheckoutFilter(show, client, QueryText("q"), OnlyOverdue: Request.Query["overdue"] == "true")
            // Nothing chosen yet: the last 30 days, or the list would contain everything that ever came back
            : new CheckoutFilter(show, client, QueryText("q"),
                Request.Query.ContainsKey("from") ? QueryDay("from") : _clock.Today().AddDays(-30).ToDateTime(TimeOnly.MinValue), QueryDay("to"));
        return _checkoutList.GetAsync(CheckoutFilter);
    }

    private async Task LoadLabelsAsync()
    {
        LocationLabels = Request.Query["show"] == "locations";
        if (LocationLabels)
        {
            var pick = Request.Query["pick"].ToString();
            Labels = (await _locations.GetAllAsync())
                .Select(l => new BarcodeLabel(l.Name, LocationLabel.Of(l.Id), null, l.Id.ToString() == pick)).ToList();
            return;
        }
        var items = (await _reportService.GetStockReportAsync()).AllItems.ToList();
        Labels = items.Where(i => !string.IsNullOrWhiteSpace(i.SKU)).Select(i => new BarcodeLabel(i.Name, i.SKU!, i.Location)).ToList();
        ItemsWithoutSku = items.Count - Labels.Count;
    }

    private string? QueryText(string name) => Request.Query[name].ToString().Trim() is { Length: > 0 } text ? text : null;
    private DateTime? QueryDay(string name) => DateInput.Parse(Request.Query[name])?.ToDateTime(TimeOnly.MinValue);
    private T QueryChoice<T>(T otherwise) where T : struct, Enum =>
        Enum.TryParse<T>(Request.Query["show"], ignoreCase: true, out var choice) && Enum.IsDefined(choice) ? choice : otherwise;

    public async Task<IActionResult> OnGetExportLostCsvAsync()
    {
        var csv = InventoryStore.Application.Services.LostReportCsv.Write((await LoadLostAsync()).Items);
        return File(CsvDownload.Bytes(csv), CsvDownload.ContentType, $"{(WrittenOff ? "written-off" : "lost")}-{_clock.Today():yyyy-MM-dd}.csv");
    }

    private async Task<LostItemsReportDto> LoadLostAsync()
    {
        WrittenOff = Request.Query["show"] == "writtenoff";
        if (!WrittenOff) return await _reportService.GetLostItemsReportAsync();

        WrittenOffFrom = QueryDay("from");
        WrittenOffTo   = QueryDay("to");
        return await _reportService.GetWrittenOffReportAsync(WrittenOffFrom, WrittenOffTo);
    }

    public IEnumerable<InventoryItemDto> ExpiredItems  { get; private set; } = [];
    public IEnumerable<InventoryItemDto> ExpiringItems { get; private set; } = [];

    public async Task OnGetAsync(string tab = "stock")
    {
        Tab = tab;
        // The server gives the data of these two only to Admin and Manager
        var canManage   = User.IsInRole("Admin") || User.IsInRole("Manager");
        CostEnabled     = canManage && await _modules.IsEnabledAsync("cost");
        ForecastEnabled = canManage && await _modules.IsEnabledAsync("forecast");
        KitsEnabled     = await _modules.IsEnabledAsync("kits");
        ReconcileEnabled = KitsEnabled && await _settings.GetAsync("module.kits.reconcile") == "true";
        MaintenanceEnabled = await _modules.IsEnabledAsync("maintenance");
        JobsEnabled = await _modules.IsEnabledAsync("jobs");
        if (tab == "jobs" && !JobsEnabled) { Tab = tab = "stock"; }
        // Don't serve the kit report when the module is off - fall back to the default tab.
        if (tab == "kits" && !KitsEnabled) { Tab = tab = "stock"; }
        if (tab == "reconcile" && !ReconcileEnabled) { Tab = tab = "stock"; }
        if (tab == "maintenance" && !MaintenanceEnabled) { Tab = tab = "stock"; }
        if (tab == "valuation" && !CostEnabled) { Tab = tab = "stock"; }
        if (tab == "forecast" && !ForecastEnabled) { Tab = tab = "stock"; }
        switch (tab)
        {
            case "checkout":
                Checkouts = await LoadCheckoutsAsync();
                Clients   = await _clients.GetAllAsync();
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
                await LoadLabelsAsync();
                break;
            case "activity":
                ActivityFrom = QueryDay("from");
                ActivityTo   = QueryDay("to");
                ActivityLogs = await _reportService.GetActivityReportAsync(ActivityFrom, ActivityTo);
                break;
            default:
                StockReport = await _reportService.GetStockReportAsync();
                break;
        }
    }
}

/// <summary>One card of the Barcode Sheet: an item or a location.</summary>
public record BarcodeLabel(string Name, string Code, string? Place, bool Ticked = false);
