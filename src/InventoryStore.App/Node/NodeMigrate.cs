using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using InventoryStore.Application.Services;
using InventoryStore.Infrastructure.Data;

namespace InventoryStore.App.Node;

/// <summary>
/// Sets up the tables of a database file or brings them up to date with the Node server's migrate command (#65 step 4,
/// server/src/db): ITEMLOGISTICS_NODE_EXE --disable-sigusr1 &lt;ITEMLOGISTICS_NODE_SERVER&gt; migrate --db &lt;file&gt;
/// [--for-restore]. Its JSON lines go to the log at their level. Exit code 0: the database is ready; anything else: the
/// app does not start, and the "refused" line says why and whether the file is as it was.
/// </summary>
internal sealed class NodeMigrate(IConfiguration config, ILogger<NodeMigrate> log) : IDatabaseSetup
{
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

    public async Task SetUpAsync(string file, bool forRestore)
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
        if (forRestore) start.ArgumentList.Add("--for-restore");
        NodeHostRules.CleanEnvironment(start.Environment);

        DatabaseSetupException? refused = null;
        using var process = new Process { StartInfo = start };
        process.OutputDataReceived += (_, e) =>
        {
            if (e.Data is not { } line) return;
            var parsed = NodeServer.Parse(line);
            if (parsed?.Event is "refused" or "usage") refused = Refusal(line, parsed.Reason);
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

    private sealed record RefusedLine(string? Code, string? Folder, long? Free, long? Need);

    // The reason, with the line's code and values when it has one (migrator.ts: a restore whose copy lacks the room to be
    // brought up to date or rebuilt, or cannot be rebuilt)
    internal static DatabaseSetupException Refusal(string line, string? reason)
    {
        RefusedLine? r = null;
        try { r = JsonSerializer.Deserialize<RefusedLine>(line, JsonSerializerOptions.Web); } catch (JsonException) { }
        return r?.Code is "restore-room" or "restore-wipe-room"
            ? new(reason ?? line, r.Code, r.Folder ?? "?", r.Free ?? 0, r.Need ?? 0)
            : new(reason ?? line, r?.Code);
    }

    // A refusal the restore page shows in the admin's language; the English reason stays in the log
    internal static string? RestoreText(Exception e) => e switch
    {
        DatabaseSetupException { Code: "restore-room" } r => T(
            "The uploaded backup could not be brought up to date: {0} has {1} MB free, {2} MB are needed. Free some space and restore again. The data in use was not changed.",
            r.Details),
        DatabaseSetupException { Code: "restore-wipe-room" } r => T(
            "The uploaded backup could not be rebuilt: {0} has {1} MB free, {2} MB are needed. Free some space and restore again. The data in use was not changed.",
            r.Details),
        DatabaseSetupException { Code: "restore-wipe-failed" } => T(
            "The uploaded backup could not be rebuilt. Restore it again; the server's log names the reason. The data in use was not changed."),
        DatabaseSetupException { Code: "restore-not-paused" } => T("Bookings could not be paused, so nothing was changed. Try again."),
        _ => null,
    };

    // Node sets up the tables or brings them up to date (#65 step 4) before anything reads them and before the app reports
    // READY. If it cannot, the app does not start; its Node lines say whether the database is as it was.
    internal static bool SetUpAtStart(IServiceProvider services, string file)
    {
        var log = services.GetRequiredService<ILogger<Program>>();
        try { services.GetRequiredService<IDatabaseSetup>().SetUpAsync(file, forRestore: false).GetAwaiter().GetResult(); }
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
