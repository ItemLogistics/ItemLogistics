using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace InventoryStore.Tests;

// One database file for the app and, later, a second program (#65, step 2): WAL, waiting for locks, BEGIN IMMEDIATE.
public class SharedDatabaseTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();
    private readonly string _folder = Directory.CreateTempSubdirectory("shared-").FullName;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        await _db.Use<AppDbContext>(async db =>
        {
            db.Users.Add(new User { Username = "alex", PasswordHash = "x" });
            await db.SaveChangesAsync();
        });
    }

    public async ValueTask DisposeAsync()
    {
        await _db.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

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

    private static object? Execute(string file, string sql)
    {
        using var connection = Open(file);
        return Execute(connection, sql);
    }

    [Fact]
    public async Task AnOlderDatabase_IsSwitchedToWalAtStart()
    {
        SqliteConnection.ClearAllPools();
        Assert.Equal("delete", Execute(_db.File, "PRAGMA journal_mode = DELETE"));

        await using var again = new StockDatabase(_db.File);
        await again.InitializeAsync();

        Assert.Equal("wal", Execute(_db.File, "PRAGMA journal_mode"));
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

    // The start-up steps keep their connection open to the end. A restore runs them on the uploaded copy, with a context
    // of its own and no pool, so no earlier connection could have set the timeout for them.
    [Fact]
    public async Task TheStartUpSteps_WaitForALockToo()
    {
        var copy = Path.Combine(_folder, "copy.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(copy));
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite($"Data Source={copy};Pooling=False").Options;
        await using var context = new AppDbContext(options);

        await new DatabaseInitializer(context, NullLogger<DatabaseInitializer>.Instance).InitializeAsync();

        var connection = (SqliteConnection)context.Database.GetDbConnection();
        Assert.Equal(System.Data.ConnectionState.Open, connection.State);
        Assert.Equal((long)SharedDatabase.BusyTimeoutMs, Execute(connection, "PRAGMA busy_timeout"));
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

    // A copy of the file alone misses what is still in the -wal file. The backup goes through SQLite and has it all.
    [Fact]
    public async Task ABackup_HasWhatIsStillInTheWal()
    {
        using var holder = Open(_db.File); // as long as a connection is open, nothing is moved out of the WAL at close
        Execute(holder, "PRAGMA wal_checkpoint(TRUNCATE)");
        var id = await _db.AddAsync(new ConsumableItem { Name = "Only in the WAL", Quantity = 3 });
        Assert.True(new FileInfo(_db.File + "-wal").Length > 0);

        var copy = Path.Combine(_folder, "copy.db");
        File.Copy(_db.File, copy);
        Assert.Equal(0L, Execute(copy, $"SELECT COUNT(*) FROM InventoryItems WHERE Id = {id}"));

        var backup = Path.Combine(_folder, "backup.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
        Assert.Equal(1L, Execute(backup, $"SELECT COUNT(*) FROM InventoryItems WHERE Id = {id}"));
    }

    // A -wal file is played into whatever database file it lies next to.
    [Fact]
    public async Task ARestore_LeavesNoJournalThatBelongsToAnotherFile()
    {
        var backup = Path.Combine(_folder, "backup.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
        await _db.AddAsync(new ConsumableItem { Name = "Later", Quantity = 1 });

        // A WAL of another database beside the place of the previous data, e.g. from a tool that was stopped
        var stranger = Path.Combine(_folder, "stranger.db");
        using (var open = Open(stranger))
        {
            Execute(open, "PRAGMA journal_mode = WAL; CREATE TABLE Strange (x); INSERT INTO Strange VALUES (1)");
            File.Copy(stranger + "-wal", _db.File + ".bak-wal");
        }

        await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));

        Assert.Equal("ok", Execute(_db.File + ".bak", "PRAGMA integrity_check"));
        Assert.Equal(1L, Execute(_db.File + ".bak", "SELECT COUNT(*) FROM InventoryItems"));
        Assert.Equal(0L, await _db.Read(db => db.InventoryItems.LongCountAsync()));
        Assert.Empty(Directory.GetFiles(_folder, "backup.db-*"));
        Assert.Equal("wal", Execute(_db.File, "PRAGMA journal_mode"));
    }
}
