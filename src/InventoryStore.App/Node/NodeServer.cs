using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Node;

/// <summary>
/// Starts the Node server beside the app (#65 step 3) and keeps it running:
/// node --disable-sigusr1 --use-system-ca &lt;ITEMLOGISTICS_NODE_SERVER&gt; serve --db &lt;database&gt; --wwwroot &lt;web root&gt;
/// --zones &lt;zones.json&gt; --app &lt;JSON&gt;, run by ITEMLOGISTICS_NODE_EXE (paths relative to the app's folder). Each start gets a new
/// random key as the first stdin line; Node listens on 127.0.0.1 on a free port, named in its ready line. A crash means a
/// restart after 1, 2, 4 … 60 s. Closing stdin on shutdown stops Node, killed after 5 s. Until it is ready, its routes give 503.
/// </summary>
internal sealed class NodeServer(IConfiguration config, IHostApplicationLifetime lifetime, IWebHostEnvironment environment,
    Services.UpdateCheckService updates, Services.UpdateInfo version, ILogger<NodeServer> log) : BackgroundService
{
    // No proxy, no redirects, no cookies and no decompression: Node's answers reach the client as Node sent them.
    internal static readonly HttpMessageInvoker Client = new(new SocketsHttpHandler
    {
        UseProxy = false, AllowAutoRedirect = false, UseCookies = false,
        AutomaticDecompression = DecompressionMethods.None, ConnectTimeout = TimeSpan.FromSeconds(2),
    });

    private static readonly TimeSpan ReadyTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan StopTimeout = TimeSpan.FromSeconds(5);
    private static readonly JsonSerializerOptions LineFormat = new(JsonSerializerDefaults.Web);

    private volatile NodeTarget? _target;

    /// <summary>Null while Node is not ready.</summary>
    public NodeTarget? Target => _target;

    /// <summary>Whether Node answers its health check now, within 2 s.</summary>
    public async Task<bool> AnswersAsync(CancellationToken cancel)
    {
        if (_target is not { } target) return false;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        timeout.CancelAfter(TimeSpan.FromSeconds(2));
        using var request = new HttpRequestMessage(HttpMethod.Get, target.Prefix + "internal/health");
        request.Headers.Add(NodeHostRules.KeyHeader, target.Key);
        try
        {
            using var response = await Client.SendAsync(request, timeout.Token);
            return response.IsSuccessStatusCode;
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException)
        {
            return false;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!string.IsNullOrWhiteSpace(config[NodeHostRules.ModeSetting]))
            log.LogWarning("{Mode} is no longer read: the Node server always runs (#65 step 3g)", NodeHostRules.ModeSetting);
        // Not before the app has started: the database is set up then.
        using (var started = CancellationTokenSource.CreateLinkedTokenSource(lifetime.ApplicationStarted, stop))
            try { await Task.Delay(Timeout.Infinite, started.Token); }
            catch (OperationCanceledException) { }
        if (stop.IsCancellationRequested) return;

        if (string.IsNullOrWhiteSpace(config[NodeHostRules.ExeSetting])
            || string.IsNullOrWhiteSpace(config[NodeHostRules.ServerSetting]))
        {
            log.LogError("The Node server is not started, as {Exe} or {Server} is not set (only a package sets them): the "
                + "translations of the scripts, the language switch and the app manifests answer 503",
                NodeHostRules.ExeSetting, NodeHostRules.ServerSetting);
            return;
        }
        var exe = Path.GetFullPath(config[NodeHostRules.ExeSetting]!, AppContext.BaseDirectory);
        var server = Path.GetFullPath(config[NodeHostRules.ServerSetting]!, AppContext.BaseDirectory);
        var crashes = 0;
        while (!stop.IsCancellationRequested)
        {
            var uptime = Stopwatch.StartNew();
            try { await RunAsync(exe, server, stop); }
            catch (Exception e) when (!stop.IsCancellationRequested)
            {
                log.LogError("The Node server could not be started ({Exe} {Server}): {Error}", exe, server, e.Message);
            }
            if (stop.IsCancellationRequested) break;
            crashes = uptime.Elapsed >= NodeHostRules.StableUptime ? 1 : crashes + 1;
            var delay = NodeHostRules.RestartDelay(crashes);
            log.LogWarning("The Node server is started again in {Seconds} s", delay.TotalSeconds);
            try { await Task.Delay(delay, stop); }
            catch (OperationCanceledException) { }
        }
    }

    // TimeZones.Options as [{"id", "display"}] in zones.json beside the database, through a temporary file; null on failure.
    private string? WriteZones(string database)
    {
        var file = Path.Combine(Path.GetDirectoryName(database)!, "zones.json");
        try
        {
            File.WriteAllText(file + ".tmp", JsonSerializer.Serialize(Utilities.TimeZones.Options.Select(z => new { id = z.Id, display = z.Display })));
            File.Move(file + ".tmp", file, true);
            return file;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            log.LogWarning(e, "The time zones for Node could not be written to {File}", file);
            return null;
        }
    }

    // What the Settings page shows of this app (server/src/lib/app-info.ts). Every user of the computer can read it: nothing secret
    private string AboutTheApp()
    {
        var proxy = Utilities.ProxyOptions.Current;
        return JsonSerializer.Serialize(new
        {
            version = version.CurrentVersion, repository = updates.IsConfigured ? config["GitHub:Repository"] : "",
            proxy = new { enabled = proxy.Enabled, redirectToTls = proxy.RedirectToTls },
            httpPort = Utilities.ProxyOptions.EffectiveHttpPort, supervised = Program.Supervised,
        });
    }

    // One run of Node, from its start to its end or to the app's shutdown.
    private async Task RunAsync(string exe, string server, CancellationToken stop)
    {
        if (!File.Exists(exe)) throw new FileNotFoundException($"{exe} does not exist");
        if (!File.Exists(server)) throw new FileNotFoundException($"{server} does not exist");
        var key = RandomNumberGenerator.GetHexString(64);
        var start = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(server)!,
        };
        // No other program opens the inspector; notifications trust the system's CAs, as HttpClient (#65 step 6); --db absolute;
        // the pages' scripts and style sheets, whose ?v= Node writes as asp-append-version, from the folder this app serves
        // them from (step 8d): its web root, in Development the project's wwwroot its static web assets point to.
        var root = environment.WebRootPath ?? Path.GetDirectoryName(environment.WebRootFileProvider.GetFileInfo("favicon.ico").PhysicalPath);
        string[] web = root is null ? [] : ["--wwwroot", Path.GetFullPath(root)];
        // The time zones the setup page offers (step 8j): this app's list, written again at every start
        string[] zones = WriteZones(Path.GetFullPath(Program.DatabaseFile)) is { } list ? ["--zones", list] : [];
        foreach (var argument in (string[])["--disable-sigusr1", "--use-system-ca", server, "serve", "--db", Path.GetFullPath(Program.DatabaseFile), .. web, .. zones, "--app", AboutTheApp()]) start.ArgumentList.Add(argument);
        NodeHostRules.CleanEnvironment(start.Environment);
        start.Environment["UV_THREADPOOL_SIZE"] = "8"; // DNS of the lookups (3) and the notifications (3) leave 2 for files (#65 7f)

        var ready = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var process = new Process { StartInfo = start };
        // Both streams are read from the first moment: a full pipe would stop Node.
        // Node never writes the key; should it ever, the log still gets "<key>" in its place.
        process.OutputDataReceived += (_, e) => { if (e.Data is { } line) OnOutput(line.Replace(key, "<key>"), ready); };
        process.ErrorDataReceived += (_, e) =>
        {
            if (e.Data is { } line) log.LogWarning("Node: {Line}", line.Replace(key, "<key>"));
        };
        process.Start();
        try
        {
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            log.LogInformation("The Node server starts, pid {Pid}", process.Id);
            await process.StandardInput.WriteLineAsync(key.AsMemory(), stop);
            await process.StandardInput.FlushAsync(stop);

            var exited = process.WaitForExitAsync(stop);
            var first = await Task.WhenAny(ready.Task, exited, Task.Delay(ReadyTimeout, stop));
            if (stop.IsCancellationRequested) return;
            if (first == exited)
            {
                log.LogError("The Node server stopped before it was ready, exit code {Code}", process.ExitCode);
                return;
            }
            if (first != ready.Task)
            {
                log.LogError("The Node server gave no ready line within {Seconds} s and is stopped",
                    ReadyTimeout.TotalSeconds);
                return;
            }
            if (ready.Task.Result <= 0) return; // OnOutput has logged why; EndAsync stops Node
            _target = new NodeTarget($"http://127.0.0.1:{ready.Task.Result}/", key, process.Id);
            log.LogInformation("The Node server is ready on 127.0.0.1:{Port}, pid {Pid}", ready.Task.Result, process.Id);
            try { await exited; }
            catch (OperationCanceledException) { return; }
            log.LogWarning("The Node server stopped, exit code {Code}", process.ExitCode);
        }
        finally
        {
            _target = null;
            await EndAsync(process);
        }
    }

    // Closing stdin tells Node the app is gone; a Node that is still there after 5 s is killed with its children.
    private async Task EndAsync(Process process)
    {
        if (process.HasExited) return;
        try { process.StandardInput.Close(); }
        catch (IOException) { }
        using var wait = new CancellationTokenSource(StopTimeout);
        try
        {
            await process.WaitForExitAsync(wait.Token);
            log.LogInformation("The Node server stopped");
            return;
        }
        catch (OperationCanceledException) { }
        log.LogWarning("The Node server did not stop within {Seconds} s and is killed", StopTimeout.TotalSeconds);
        try { process.Kill(entireProcessTree: true); }
        catch (InvalidOperationException) { return; } // gone in the meantime
        await process.WaitForExitAsync(CancellationToken.None);
    }

    // Node writes one JSON object per line; anything else (a message of Node itself) is logged as it is.
    private void OnOutput(string line, TaskCompletionSource<int> ready)
    {
        var parsed = Parse(line);
        if (parsed?.Event == "ready")
        {
            // Only the loopback address: anything else would open Node to the network, so it is not used. Only the first
            // ready line counts; RunAsync stops a Node whose first one names anything else.
            var loopback = parsed.Hostname == "127.0.0.1" && parsed.Port is > 0 and < 65536;
            if (ready.TrySetResult(loopback ? parsed.Port!.Value : -1) && !loopback)
                log.LogError("The Node server's ready line names {Host}:{Port}, not a port on 127.0.0.1: it is not used "
                    + "and is stopped", parsed.Hostname, parsed.Port);
        }
        log.Log(LevelOf(parsed), "Node: {Line}", line);
    }

    internal static NodeLine? Parse(string line)
    {
        try { return JsonSerializer.Deserialize<NodeLine>(line, LineFormat); }
        catch (JsonException) { return null; }
    }

    internal static LogLevel LevelOf(NodeLine? line) => line?.Level switch
    {
        "debug" => LogLevel.Debug, "warn" => LogLevel.Warning, "error" => LogLevel.Error, _ => LogLevel.Information,
    };

    internal sealed record NodeLine(string? Level, string? Event, string? Hostname, int? Port, string? Reason);
}
