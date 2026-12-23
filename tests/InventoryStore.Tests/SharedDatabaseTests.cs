using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// One database file for the app and, later, a second program (#65, step 2): WAL, waiting for locks, BEGIN IMMEDIATE.
public class SharedDatabaseTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        await _db.Use<AppDbContext>(async db =>
        {
            db.Users.Add(new User { Username = "alex", PasswordHash = "x" });
            await db.SaveChangesAsync();
        });
    }

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    // Another program's connection: no pool, and it fails at once on a lock unless told to wait.
    private static SqliteConnection Open(string file)
    {
        var connection = new SqliteConnection($"Data Source={file};Pooling=False;Default Timeout=1");
        connection.Open();
        return connection;
    }

    private static object? Execute(SqliteConnection connection, string sql)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }

    [Fact]
    public async Task EveryConnection_WaitsForALock()
    {
        var timeout = await _db.Read(async db =>
        {
            await db.Database.OpenConnectionAsync();
            return Execute((SqliteConnection)db.Database.GetDbConnection(), "PRAGMA busy_timeout");
        });
        Assert.Equal((long)SharedDatabase.BusyTimeoutMs, timeout);
    }

    // BEGIN IMMEDIATE takes the write lock before the first read, so nothing that the work reads can be changed by
    // another program before it writes. A deferred BEGIN would take it only at the first write.
    [Fact]
    public async Task RunAsync_HoldsTheWriteLockBeforeTheWorkReadsAnything()
    {
        using var other = Open(_db.File);
        Execute(other, "PRAGMA busy_timeout = 0");

        var (writer, reader) = await _db.Use<IStockTransaction, (SqliteException?, object?)>(stock => stock.RunAsync(() =>
        {
            var refused = Assert.Throws<SqliteException>(() => Execute(other, "BEGIN IMMEDIATE"));
            // WAL: reading goes on meanwhile
            return Task.FromResult<(SqliteException?, object?)>((refused, Execute(other, "SELECT COUNT(*) FROM Users")));
        }));

        Assert.Equal(5, writer!.SqliteErrorCode); // SQLITE_BUSY
        Assert.Equal(1L, reader);
        Execute(other, "BEGIN IMMEDIATE; ROLLBACK");
    }
}
