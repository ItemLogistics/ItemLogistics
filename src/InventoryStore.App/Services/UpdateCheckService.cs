using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Services;

public class UpdateInfo
{
    public bool    HasUpdate      { get; set; }
    public string  CurrentVersion { get; set; } = "0.0.0";
    public string? LatestVersion  { get; set; }
    public string? ReleaseUrl     { get; set; }
    public string? ReleaseNotes   { get; set; }
    public DateTime? LastChecked  { get; set; }
}

public class UpdateCheckService : BackgroundService
{
    private readonly UpdateInfo _info;
    private readonly IConfiguration _config;
    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<UpdateCheckService> _logger;

    /// <summary>False in builds that name no repository to ask.</summary>
    public bool IsConfigured => !string.IsNullOrWhiteSpace(_config["GitHub:Repository"]);

    public UpdateCheckService(UpdateInfo info, IConfiguration config, IServiceScopeFactory scopes, ILogger<UpdateCheckService> logger)
    {
        _scopes = scopes;
        _info   = info;
        _config = config;
        _logger = logger;

        // Version comes from one of two places, in order:
        //  1. appsettings ("AppVersion"), if somebody sets it there.
        //  2. The assembly's InformationalVersion - stamped into both the Windows and Linux
        //     builds by every build script (-p:InformationalVersion=...). We read it from the
        //     assembly attribute rather than FileVersionInfo because Assembly.Location is empty
        //     in a single-file published app, which would otherwise fall to "dev".
        var configured = config["AppVersion"];
        if (!string.IsNullOrWhiteSpace(configured) && configured != "dev")
        {
            _info.CurrentVersion = configured.TrimStart('v');
        }
        else
        {
            _info.CurrentVersion = ReadAssemblyVersion() ?? "dev";
        }
    }

    private static string? ReadAssemblyVersion()
    {
        // The release workflow stamps this (-p:InformationalVersion=YY.MMDD.HHMM) on both the
        // Windows and Linux builds. Unset in local dev, where it defaults to the assembly version
        // ("1.0.0"); treat that as no version so dev shows "dev". May carry a "+<commit>" suffix.
        var info = typeof(UpdateCheckService).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
            .InformationalVersion?.Split('+')[0].TrimStart('v');

        return string.IsNullOrWhiteSpace(info) || info == "1.0.0" || info == "0.0.0" ? null : info;
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        // Initial check after a short delay to not block startup
        await Task.Delay(TimeSpan.FromSeconds(15), ct).ConfigureAwait(false);
        if (!ct.IsCancellationRequested) await CheckAsync(ct);

        while (!ct.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromHours(24), ct).ConfigureAwait(false);
            if (!ct.IsCancellationRequested) await CheckAsync(ct);
        }
    }

    public Task CheckNowAsync() => CheckAsync(CancellationToken.None);

    /// <summary>Takes the notice about a newer version away, after the check was turned off.</summary>
    public void Forget()
    {
        _info.HasUpdate   = false;
        _info.LastChecked = null;
    }

    private async Task<bool> IsOnAsync()
    {
        using var scope = _scopes.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<InternetSwitches>().IsOnAsync(InternetSwitches.Updates);
    }

    private async Task CheckAsync(CancellationToken ct)
    {
        var repo = _config["GitHub:Repository"];
        if (string.IsNullOrWhiteSpace(repo)) return;

        try
        {
            if (!await IsOnAsync()) return;

            using var http = new HttpClient();
            http.DefaultRequestHeaders.UserAgent.ParseAdd("InventoryStore/1.0");
            http.Timeout = TimeSpan.FromSeconds(10);

            var json = await http.GetStringAsync(
                $"https://api.github.com/repos/{repo}/releases/latest", ct);
            // Turned off while it was asking.
            if (!await IsOnAsync()) return;

            using var doc   = JsonDocument.Parse(json);
            var root        = doc.RootElement;
            var tagName     = root.GetProperty("tag_name").GetString() ?? "";
            var latestVer   = tagName.TrimStart('v');
            var releaseUrl  = root.GetProperty("html_url").GetString();
            var body        = root.TryGetProperty("body", out var b) ? b.GetString() : null;

            _info.LatestVersion = latestVer;
            _info.ReleaseUrl    = releaseUrl;
            _info.ReleaseNotes  = body;
            _info.LastChecked   = DateTime.UtcNow;
            _info.HasUpdate     = IsNewer(latestVer, _info.CurrentVersion);

            _logger.LogInformation("Update check: current={Current} latest={Latest} hasUpdate={Has}",
                _info.CurrentVersion, latestVer, _info.HasUpdate);
        }
        // An answer that takes too long is an OperationCanceledException as well. If it got out, it would end the app.
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            _logger.LogWarning("Update check failed: {Msg}", ex.Message);
        }
    }

    private static bool IsNewer(string latest, string current) => ReleaseVersion.IsNewer(latest, current);
}
