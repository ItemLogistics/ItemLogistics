using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace InventoryStore.Infrastructure.Data;

public class DatabaseBackup
{
    private readonly AppDbContext _context;
    private readonly ILoggerFactory _loggers;
    private readonly IDatabaseSetup _setup;
    private readonly string _liveFile;

    public DatabaseBackup(AppDbContext context, ILoggerFactory loggers, IDatabaseSetup setup)
    {
        _context = context;
        _loggers = loggers;
        _setup = setup;
        _liveFile = new SqliteConnectionStringBuilder(context.Database.GetConnectionString()).DataSource;
    }

    // Where the previous data is kept after a restore.
    public string PreviousFile => _liveFile + ".bak";

    // Writes a complete copy into a new file, while the app keeps running.
    public async Task CreateAsync(string file)
    {
        await using var live = await OpenAsync(_liveFile);
        // VACUUM INTO leaves no journal files next to the copy.
        await using var command = live.CreateCommand();
        command.CommandText = "VACUUM INTO $file";
        command.Parameters.AddWithValue("$file", file);
        await command.ExecuteNonQueryAsync();
    }

    // Replaces all data with the backup. The given file is changed on the way, so pass a copy.
    // Throws InvalidDataException if it is not an intact backup of this app. The data stays as it is then.
    // holdNode holds Node's writes back (true) around the copying, and throws when Node does not confirm it.
    public async Task RestoreAsync(string file, Func<bool, Task>? holdNode = null)
    {
        if (!await IsIntactAsync(file))
            throw new InvalidDataException("Not an intact backup of this app.");

        var hadLocations = await HasLocationsAsync(file);

        // An older backup lacks newer tables and columns. Adding them first means a failure cannot hurt the live data.
        // Throws DatabaseSetupException then, which the page shows as the reason. It also gives every account a new
        // stamp and ends the sign-ins kept in the copy: everybody signs in again, the device that restores keeps its own.
        await _setup.SetUpAsync(file, forRestore: true);

        await StockTransaction.PauseAsync(async () =>
        {
            try
            {
                if (holdNode is not null) await holdNode(true);
                await KeepLocationLabelsAsync(file, hadLocations);
                await KeepNumbersGoingForwardAsync(file);
                await ReplaceAsync(file);
                await ForgetOwedWipeAsync();
            }
            finally
            {
                // Also when the pause was not confirmed: Node may hold its writes all the same. The hold ends by itself.
                try { if (holdNode is not null) await holdNode(false); }
                catch (Exception ex) { _loggers.CreateLogger<DatabaseBackup>().LogWarning(ex, "Node's writes were not released after the restore."); }
            }
        });

        // What this request read before is the old data; reading it again must give the restored data.
        _context.ChangeTracker.Clear();
    }

    private static async Task<bool> HasLocationsAsync(string file)
    {
        await using var backup = await OpenAsync(file);
        return await QueryAsync(backup, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'Locations'") is not null;
    }

    // The label of a location contains its id. A label printed after the backup was made must not open another location.
    private async Task KeepLocationLabelsAsync(string file, bool hadLocations)
    {
        // The backup is older than the table and has just been given new ids: use those of the live data instead.
        const string takeLiveIds = @"
            UPDATE Locations SET Id = -Id;
            UPDATE Locations SET Id = (SELECT l.Id FROM live.Locations l WHERE l.Name = Locations.Name)
                WHERE Name IN (SELECT Name FROM live.Locations);
            UPDATE Locations SET Id = (SELECT COALESCE(MAX(seq), 0) FROM live.sqlite_sequence WHERE name = 'Locations') - Id
                WHERE Id < 0;";
        try
        {
            await using var backup = await OpenAsync(file);
            await using var attach = backup.CreateCommand();
            attach.CommandText = "ATTACH DATABASE $live AS live";
            attach.Parameters.AddWithValue("$live", _liveFile);
            await attach.ExecuteNonQueryAsync();

            // New locations continue after the highest id ever given out, in the backup or in the live data.
            await QueryAsync(backup, $@"
                BEGIN;
                {(hadLocations ? "" : takeLiveIds)}
                CREATE TEMP TABLE LastId AS SELECT MAX(Id) AS Id FROM (
                    SELECT seq AS Id FROM main.sqlite_sequence WHERE name = 'Locations'
                    UNION ALL SELECT seq FROM live.sqlite_sequence WHERE name = 'Locations'
                    UNION ALL SELECT MAX(Id) FROM main.Locations);
                DELETE FROM main.sqlite_sequence WHERE name = 'Locations';
                INSERT INTO main.sqlite_sequence (name, seq) SELECT 'Locations', Id FROM LastId WHERE Id IS NOT NULL;
                COMMIT");
        }
        catch (SqliteException ex)
        {
            // The live data may be the damaged one. The restore is more important than the labels.
            _loggers.CreateLogger<DatabaseBackup>().LogWarning(ex, "Could not compare the locations of the backup with the current ones.");
        }
    }

    // A number given after the backup was made may already be on a label: a template of the backup goes on from
    // where the same template (same id or same prefix, ignoring the case) has got to in the current data.
    private async Task KeepNumbersGoingForwardAsync(string file)
    {
        try
        {
            List<(long Id, string Prefix, long Next)> current;
            await using (var live = await OpenAsync(_liveFile))
                current = await NumberTemplatesAsync(live);

            await using var backup = await OpenAsync(file);
            foreach (var (id, prefix, next) in await NumberTemplatesAsync(backup))
            {
                var reached = current
                    .Where(t => t.Id == id || string.Equals(t.Prefix, prefix, StringComparison.OrdinalIgnoreCase))
                    .Select(t => t.Next).DefaultIfEmpty(next).Max();
                if (reached <= next) continue;
                await using var update = backup.CreateCommand();
                update.CommandText = "UPDATE NumberTemplates SET NextNumber = $next WHERE Id = $id";
                update.Parameters.AddWithValue("$next", reached);
                update.Parameters.AddWithValue("$id", id);
                await update.ExecuteNonQueryAsync();
            }
        }
        catch (SqliteException ex)
        {
            // As with the locations: the restore is more important.
            _loggers.CreateLogger<DatabaseBackup>().LogWarning(ex, "Could not compare the number templates of the backup with the current ones.");
        }
    }

    private static async Task<List<(long Id, string Prefix, long Next)>> NumberTemplatesAsync(SqliteConnection connection)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT Id, Prefix, NextNumber FROM NumberTemplates";
        await using var reader = await command.ExecuteReaderAsync();
        var templates = new List<(long, string, long)>();
        while (await reader.ReadAsync())
            templates.Add((reader.GetInt64(0), reader.GetString(1), reader.GetInt64(2)));
        return templates;
    }

    private async Task ReplaceAsync(string file)
    {
        await using var live = await OpenAsync(_liveFile);
        await KeepPreviousAsync(live);

        await using var backup = await OpenAsync(file);

        // SQLite cannot change the page size of the live database while it is in use.
        var pageSize = await QueryAsync(live, "PRAGMA page_size");
        if (!Equals(await QueryAsync(backup, "PRAGMA page_size"), pageSize))
            await QueryAsync(backup, $"PRAGMA journal_mode = DELETE; PRAGMA page_size = {pageSize}; VACUUM");

        // The file must not be replaced: connections that are still open would write their old pages into the new one.
        // This copies the content in one transaction, waits for a running one and leaves everything as it was on an error.
        backup.BackupDatabase(live);
    }

    // Node's reminder of a wipe still owed (server/src/db/wipe.ts) goes once the rebuilt copy's pages are all in the file:
    // the old pages are then only in the .bak. While another connection reads the -wal file, or on an error, it stays.
    private async Task ForgetOwedWipeAsync()
    {
        var reminder = _liveFile + ".wipe-pending";
        if (!File.Exists(reminder)) return;
        var log = _loggers.CreateLogger<DatabaseBackup>();
        try
        {
            await using var live = await OpenAsync(_liveFile);
            await using var command = live.CreateCommand();
            command.CommandText = "PRAGMA wal_checkpoint(TRUNCATE)";
            await using (var reader = await command.ExecuteReaderAsync())
                if (!await reader.ReadAsync() || reader.GetInt64(0) != 0) return;
            File.Delete(reminder);
            log.LogInformation("The restore replaced every page, so no wipe is owed any more; the old pages are only in {File} now.", PreviousFile);
        }
        catch (Exception ex) when (ex is SqliteException or IOException)
        {
            log.LogWarning(ex, "The reminder {File} of a wipe still owed was kept.", reminder);
        }
    }

    private async Task KeepPreviousAsync(SqliteConnection live)
    {
        var copy = PreviousFile + ".new";
        try
        {
            // A journal left by an earlier copy would be played into this one when it is opened.
            DeleteWithJournals(copy);
            // Copies the pages without reading what is in them. The live database may be the damaged one.
            await using (var connection = await OpenAsync(copy))
                live.BackupDatabase(connection);
            // A journal left beside the old copy would be played into the new one, as if it belonged to it.
            DeleteWithJournals(PreviousFile, keepFile: true);
            File.Move(copy, PreviousFile, overwrite: true);
        }
        catch
        {
            // On a full disk, half a copy would leave no space for the app.
            DeleteWithJournals(copy);
            throw;
        }
    }

    private static void DeleteWithJournals(string file, bool keepFile = false)
    {
        foreach (var path in new[] { file + "-journal", file + "-wal", file + "-shm" }.Concat(keepFile ? [] : [file]))
            File.Delete(path);
    }

    private static async Task<bool> IsIntactAsync(string file)
    {
        try
        {
            await using var connection = await OpenAsync(file);
            // Without a user the setup page would open, and anybody could create the first admin.
            return await QueryAsync(connection, "PRAGMA integrity_check") is "ok"
                && await QueryAsync(connection, "SELECT COUNT(*) FROM InventoryItems") is long
                && await QueryAsync(connection, "SELECT COUNT(*) FROM Users") is > 0L;
        }
        catch (SqliteException)
        {
            return false;
        }
    }

    // Without pooling, so that no connection keeps a temporary file open.
    private static string ConnectionString(string file) =>
        new SqliteConnectionStringBuilder { DataSource = file, Pooling = false }.ToString();

    private static async Task<SqliteConnection> OpenAsync(string file)
    {
        var connection = new SqliteConnection(ConnectionString(file));
        await connection.OpenAsync();
        SharedDatabase.Prepare(connection);
        return connection;
    }

    private static async Task<object?> QueryAsync(SqliteConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        return await command.ExecuteScalarAsync();
    }
}
