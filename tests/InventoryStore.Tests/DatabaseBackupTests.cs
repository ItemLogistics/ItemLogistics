using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

public class DatabaseBackupTests : IAsyncLifetime
{
    private const int Plenty = 1_000_000;
    private readonly StockDatabase _db = new();
    private readonly string _folder = Directory.CreateTempSubdirectory("backup-").FullName;
    private int _screws;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        await _db.Use<AppDbContext>(async db =>
        {
            db.Users.Add(new User { Username = "alex", PasswordHash = "x" });
            await db.SaveChangesAsync();
        });
        _screws = await _db.AddAsync(new ConsumableItem { Name = "Screws", Quantity = Plenty });
    }

    public async ValueTask DisposeAsync()
    {
        await _db.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

    private async Task<string> BackupAsync(string? change = null)
    {
        var file = Path.Combine(_folder, $"{Guid.NewGuid():N}.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(file));
        if (change is not null) Execute(file, change);
        return file;
    }

    private static object? Execute(string file, string sql)
    {
        using var connection = new SqliteConnection($"Data Source={file};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }

    private Task RestoreAsync(string file) => _db.Use<DatabaseBackup>(b => b.RestoreAsync(file));
    private Task Consume(string? job = null) => _db.Use<ICheckoutService>(
        s => s.ConsumeAsync(new ConsumeItemDto(_screws, 1, null, job), 1, "alex"));
    private async Task<int> Stock() => (await _db.ItemAsync<ConsumableItem>(_screws)).Quantity;

    [Fact]
    public async Task Restoring_ReplacesTheDataAndKeepsThePreviousOne()
    {
        var backup = await BackupAsync();
        await Consume();
        await _db.AddAsync(new ConsumableItem { Name = "Added later", Quantity = 1 });

        await RestoreAsync(backup);

        Assert.Equal(Plenty, await Stock());
        Assert.Equal(1, await _db.Read(db => db.InventoryItems.CountAsync()));
        Assert.Equal(Plenty - 1L, Execute(_db.File + ".bak", $"SELECT Quantity FROM InventoryItems WHERE Id = {_screws}"));
        Assert.Equal(2L, Execute(_db.File + ".bak", "SELECT COUNT(*) FROM InventoryItems"));
    }

    private Task AddLocation(string name) => _db.Use<ILocationService>(l => l.CreateAsync(name, 1, "alex"));
    private async Task<string> Locations() =>
        string.Join(", ", await _db.Read(db => db.Locations.OrderBy(l => l.Id).Select(l => l.Id + " " + l.Name).ToListAsync()));

    [Fact]
    public async Task ALabelPrintedAfterTheBackup_DoesNotOpenANewLocation()
    {
        await AddLocation("A");
        var backup = await BackupAsync();
        await AddLocation("X");

        await RestoreAsync(backup);
        await AddLocation("Y");

        Assert.Equal("1 A, 3 Y", await Locations());
    }

    [Fact]
    public async Task ABackupFromBeforeTheLabels_TakesTheLabelsInUse()
    {
        foreach (var location in new[] { "B", "C", "D" })
            await _db.AddAsync(new ConsumableItem { Name = "Tape", Quantity = 1, Location = location });
        var backup = await BackupAsync("DROP TABLE Locations");
        foreach (var location in new[] { "A", "D", "C", "E" })
            await AddLocation(location);

        await RestoreAsync(backup);
        await AddLocation("Y");

        Assert.Equal("2 D, 3 C, 5 B, 6 Y", await Locations());
    }

    [Fact]
    public async Task RestoringWhileOthersKeepWorking_EndsWithAnIntactDatabase()
    {
        // Enough data that a copy of the pages takes a moment.
        await _db.Use<AppDbContext>(async db =>
        {
            db.ActivityLogs.AddRange(Enumerable.Range(0, 3000).Select(i => new ActivityLog { Action = "Old", Username = "alex", Details = new string('x', 200) }));
            await db.SaveChangesAsync();
        });
        var backup = await BackupAsync("DELETE FROM ActivityLogs; UPDATE InventoryItems SET Name = 'From the backup'");

        using var stop = new CancellationTokenSource();
        var changes = 0;
        async Task Repeat(Func<Task> change)
        {
            while (!stop.IsCancellationRequested) { await change(); Interlocked.Increment(ref changes); }
        }
        // Stock changes wait for a restore. Everything else does not, like the activity log.
        Task Log() => _db.Use<AppDbContext>(db => { db.ActivityLogs.Add(new ActivityLog { Action = "New", Username = "alex" }); return db.SaveChangesAsync(); });
        var work = new Func<Task>[] { () => Consume(), Log, Log }.Select(change => Task.Run(() => Repeat(change))).ToList();

        for (var round = 0; round < 10; round++)
        {
            var copy = Path.Combine(_folder, "round.db");
            File.Copy(backup, copy, overwrite: true);
            await RestoreAsync(copy);

            Assert.Equal("From the backup", (await _db.ItemAsync<ConsumableItem>(_screws)).Name);
            Assert.Equal(0, await _db.Read(db => db.ActivityLogs.CountAsync(l => l.Action == "Old")));
            Assert.Equal("ok", Execute(_db.File, "PRAGMA integrity_check"));
            await _db.Use<AppDbContext>(db => db.InventoryItems.ExecuteUpdateAsync(s => s.SetProperty(i => i.Name, "Changed")));
        }
        stop.Cancel();
        await Task.WhenAll(work);

        Assert.True(changes > 0);
        Assert.Equal(Plenty - await _db.Read(db => db.StockMovements.CountAsync()), await Stock());
    }

    [Fact]
    public async Task ADamagedDatabase_CanBeReplacedByABackup()
    {
        await _db.Use<AppDbContext>(async db =>
        {
            db.ActivityLogs.AddRange(Enumerable.Range(0, 500).Select(i => new ActivityLog { Action = "Old", Username = "alex", Details = new string('x', 200) }));
            await db.SaveChangesAsync();
        });
        var backup = await BackupAsync();
        Execute(_db.File, "PRAGMA wal_checkpoint(TRUNCATE)");
        var page = (long)Execute(_db.File, "SELECT rootpage FROM sqlite_master WHERE name = 'ActivityLogs'")!;
        await using (var file = new FileStream(_db.File, FileMode.Open, FileAccess.Write, FileShare.ReadWrite))
        {
            file.Position = (page - 1) * 4096;
            file.Write(Enumerable.Repeat((byte)0xAB, 4096).ToArray());
        }
        Assert.NotEqual("ok", Execute(_db.File, "PRAGMA integrity_check"));

        await RestoreAsync(backup);

        Assert.Equal("ok", Execute(_db.File, "PRAGMA integrity_check"));
        Assert.Equal(500, await _db.Read(db => db.ActivityLogs.CountAsync()));
    }

    [Fact]
    public async Task IfThePreviousDataCannotBeKept_NothingChangesAndNothingIsLeftOver()
    {
        var backup = await BackupAsync();
        await Consume();
        // A folder in the place of the file, so it cannot be written.
        Directory.CreateDirectory(_db.File + ".bak");

        await Assert.ThrowsAnyAsync<Exception>(() => RestoreAsync(backup));

        Assert.Equal(Plenty - 1, await Stock());
        Assert.False(File.Exists(_db.File + ".bak.new"));
        Directory.Delete(_db.File + ".bak");
    }

    [Theory]
    [InlineData("text")]
    [InlineData("empty")]
    [InlineData("damaged")]
    [InlineData("other app")]
    [InlineData("no user")]
    public async Task AFileThatIsNoIntactBackup_IsRefused(string kind)
    {
        var file = await BackupAsync(kind switch
        {
            "other app" => "DROP TABLE InventoryItems",
            "no user"   => "DELETE FROM Users",
            _           => null
        });
        if (kind == "text") await File.WriteAllTextAsync(file, "Name;Quantity", TestContext.Current.CancellationToken);
        if (kind == "empty") await File.WriteAllBytesAsync(file, [], TestContext.Current.CancellationToken);
        if (kind == "damaged")
        {
            var bytes = await File.ReadAllBytesAsync(file, TestContext.Current.CancellationToken);
            Array.Fill(bytes, (byte)0xAB, 8 * 4096, bytes.Length - 8 * 4096);
            await File.WriteAllBytesAsync(file, bytes, TestContext.Current.CancellationToken);
        }
        await Consume();

        await Assert.ThrowsAsync<InvalidDataException>(() => RestoreAsync(file));

        Assert.Equal(Plenty - 1, await Stock());
        Assert.False(File.Exists(_db.File + ".bak"));
    }

    [Fact]
    public async Task ABackupFromAnOlderVersion_WorksWithoutARestart()
    {
        var backup = await BackupAsync("ALTER TABLE StockMovements DROP COLUMN JobNumber; DROP TABLE MaintenanceVisits; DROP TABLE PasswordResetTokens");

        await RestoreAsync(backup);
        await Consume("J-7");

        Assert.Equal("J-7", (await _db.Read(db => db.StockMovements.SingleAsync())).JobNumber);
        Assert.Equal(0, await _db.Read(db => db.MaintenanceVisits.CountAsync()));
    }

    [Fact]
    public async Task ABackupWithAnotherPageSize_CanBeRestored()
    {
        var backup = await BackupAsync("PRAGMA page_size = 8192; VACUUM");
        Assert.Equal(8192L, Execute(backup, "PRAGMA page_size"));
        await Consume();

        await RestoreAsync(backup);

        Assert.Equal(Plenty, await Stock());
    }
}
