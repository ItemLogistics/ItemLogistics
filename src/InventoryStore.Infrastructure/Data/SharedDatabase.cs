using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace InventoryStore.Infrastructure.Data;

// The database file is shared by more than one connection and, later, by a second program (#65): WAL lets readers go on
// while one writes, and every connection waits for a lock instead of failing at once with "database is locked".
public sealed class SharedDatabase : DbConnectionInterceptor
{
    // As long as Microsoft.Data.Sqlite retries a statement (its default command timeout), and long enough for a restore,
    // which copies the whole database in one write transaction.
    public const int BusyTimeoutMs = 30_000;

    public static readonly SharedDatabase Interceptor = new();

    public static void Prepare(DbConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = $"PRAGMA busy_timeout = {BusyTimeoutMs}";
        command.ExecuteNonQuery();
    }

    // Kept in the file, so it needs to be set once; returns the mode the database is in afterwards.
    public static string? UseWriteAheadLog(DbConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA journal_mode = WAL";
        return command.ExecuteScalar() as string;
    }

    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData) => Prepare(connection);

    public override Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken cancellationToken = default)
    { Prepare(connection); return Task.CompletedTask; }
}
