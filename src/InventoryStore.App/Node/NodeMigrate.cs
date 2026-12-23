using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using InventoryStore.Application.Services;
using InventoryStore.Infrastructure.Data;

namespace InventoryStore.App.Node;

/// <summary>
/// Sets up the tables of a database file or brings them up to date with the Node server's migrate command (#65 step 4,
/// server/src/db): ITEMLOGISTICS_NODE_EXE --disable-sigusr1 &lt;ITEMLOGISTICS_NODE_SERVER&gt; migrate --db &lt;file&gt;.
/// Its JSON lines go to the log at their level. Exit code 0: the database is ready; anything else: the
/// app does not start, and the "refused" line says why and whether the file is as it was.
/// </summary>
internal sealed class NodeMigrate(IConfiguration config, ILogger<NodeMigrate> log) : IDatabaseSetup
{
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

    public async Task SetUpAsync(string file)
    {
        if (string.IsNullOrWhiteSpace(config[NodeHostRules.ExeSetting]) || string.IsNullOrWhiteSpace(config[NodeHostRules.ServerSetting]))
            throw new DatabaseSetupException($"{NodeHostRules.ExeSetting} and {NodeHostRules.ServerSetting} are not set (a package sets "
                + "them), so Node cannot set up the database");
        var exe = Path.GetFullPath(config[NodeHostRules.ExeSetting]!, AppContext.BaseDirectory);
        var server = Path.GetFullPath(config[NodeHostRules.ServerSetting]!, AppContext.BaseDirectory);
        var start = new ProcessStartInfo(exe)
        {
            UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = Path.GetDirectoryName(server)!,
        };
        foreach (var argument in new[] { "--disable-sigusr1", server, "migrate", "--db", Path.GetFullPath(file) }) start.ArgumentList.Add(argument);
        NodeHostRules.CleanEnvironment(start.Environment);

        DatabaseSetupException? refused = null;
        using var process = new Process { StartInfo = start };
        process.OutputDataReceived += (_, e) =>
        {
            if (e.Data is not { } line) return;
            var parsed = NodeServer.Parse(line);
            if (parsed?.Event is "refused" or "usage") refused = new(parsed.Reason ?? line);
            log.Log(NodeServer.LevelOf(parsed), "Node: {Line}", line);
        };
        process.ErrorDataReceived += (_, e) => { if (e.Data is { } line) log.LogWarning("Node: {Line}", line); };
        try { process.Start(); }
        catch (Win32Exception e) { throw new DatabaseSetupException($"{exe} could not be started: {e.Message}"); }
        process.StandardInput.Close();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        using var timeout = new CancellationTokenSource(Timeout);
        try { await process.WaitForExitAsync(timeout.Token); }
        catch (OperationCanceledException)
        {
            process.Kill(entireProcessTree: true);
            throw new DatabaseSetupException($"migrate did not end within {Timeout.TotalMinutes} minutes and was stopped; what it committed stays");
        }
        if (process.ExitCode != 0) throw refused ?? new DatabaseSetupException($"migrate ended with exit code {process.ExitCode}");
    }

    // Node sets up the tables or brings them up to date (#65 step 4) before anything reads them and before the app reports
    // READY. If it cannot, the app does not start; its Node lines say whether the database is as it was.
    internal static bool SetUpAtStart(IServiceProvider services, string file)
    {
        var log = services.GetRequiredService<ILogger<Program>>();
        try { services.GetRequiredService<IDatabaseSetup>().SetUpAsync(file).GetAwaiter().GetResult(); }
        catch (DatabaseSetupException e)
        {
            log.LogCritical("The database could not be set up, so the app does not start: {Reason}. The Node lines before say what was done.", e.Message);
            return false;
        }
        using var scope = services.CreateScope();
        try
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            foreach (var difference in StockCounterCheck.FindDifferencesAsync(db).GetAwaiter().GetResult())
                log.LogWarning("Stock counter does not match the records. {Difference}", difference);
        }
        // Only a report, so it must not keep the app from starting.
        catch (Exception ex) { log.LogWarning(ex, "Stock counters could not be compared with the records."); }
        return true;
    }
}
