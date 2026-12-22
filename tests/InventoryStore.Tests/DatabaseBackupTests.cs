using System.Globalization;
using InventoryStore.App.Node;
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

    private Task RestoreAsync(string file, Func<bool, Task>? holdNode = null) => _db.Use<DatabaseBackup>(b => b.RestoreAsync(file, holdNode));
    private Task Consume() => _db.Use<IServiceProvider>(s => s.Consume(_screws));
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

    // Node saves a list of scanned items by its id with its bookings (server/src/stock/scan-requests.ts), so that it is booked once: a
    // restore must bring back the ids of the backup with the stock of the backup, and none booked after it
    [Fact]
    public async Task ARestore_BringsBackTheScannedListsOfTheBackup_WithTheirBookings()
    {
        Task Booked(string id) => _db.Use<AppDbContext>(db => db.Database.ExecuteSqlAsync(
            $"INSERT INTO ScanRequests (UserId, RequestId, CreatedAt, Result, Discarded) VALUES (1, {id}, '2026-12-01 08:00:00', '', 0)"));
        object? Lists() => Execute(_db.File, "SELECT group_concat(RequestId) FROM ScanRequests");
        await Booked("before");
        await Consume();
        var (backup, old) = (await BackupAsync(), await BackupAsync("DROP TABLE ScanRequests"));
        await Booked("after");
        await Consume();

        await RestoreAsync(backup);
        Assert.Equal(("before", Plenty - 1), (Lists(), await Stock()));

        // From before the table
        await RestoreAsync(old);
        Assert.Equal((DBNull.Value, Plenty - 1), (Lists(), await Stock()));
        await Booked("before");
        Assert.Equal("before", Lists());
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
        async Task Repeat(Func<Task> change) // with a pause: SQLite's lock has no queue, and without one a writer can wait for ever
        {
            while (!stop.IsCancellationRequested) { await change(); Interlocked.Increment(ref changes); await Task.Delay(20); }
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

    // #65 step 10: Node books too, so its writes are held back from before the first step until the restore is over
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task NodesWritesAreHeldAroundTheRestore_AlsoWhenItFails(bool fails)
    {
        var backup = await BackupAsync();
        await Consume();
        if (fails) Directory.CreateDirectory(_db.File + ".bak");
        var calls = new List<(bool On, bool Kept, int Stock)>();

        var failure = await Record.ExceptionAsync(() => RestoreAsync(backup, async on => calls.Add((on, File.Exists(_db.File + ".bak"), await Stock()))));

        Assert.Equal(fails, failure is not null);
        Assert.Equal([(true, false, Plenty - 1), (false, !fails, fails ? Plenty - 1 : Plenty)], calls);
        if (fails) Directory.Delete(_db.File + ".bak");
    }

    [Fact]
    public async Task IfNodeDoesNotConfirmThePause_NothingChanges()
    {
        var (backup, calls) = (await BackupAsync(), new List<bool>());
        await Consume();

        await Assert.ThrowsAsync<IOException>(() => RestoreAsync(backup, on => { calls.Add(on); throw new IOException("no answer"); }));

        Assert.Equal([true, false], calls);
        Assert.Equal(Plenty - 1, await Stock());
        Assert.False(File.Exists(_db.File + ".bak"));
        // A release that fails is only logged: the restore itself is done
        await RestoreAsync(backup, on => on ? Task.CompletedTask : throw new IOException("no answer"));
        Assert.Equal(Plenty, await Stock());
    }

    [Theory]
    [InlineData("text")]
    [InlineData("empty")]
    [InlineData("damaged")]
    [InlineData("other app")]
    [InlineData("no user")]
    [InlineData("refused by migrate")]
    public async Task AFileThatIsNoIntactBackup_IsRefused(string kind)
    {
        var file = await BackupAsync(kind switch
        {
            "other app" => "DROP TABLE InventoryItems",
            "no user"   => "DELETE FROM Users",
            "refused by migrate" => "CREATE TABLE RefusedByMigrate (x)",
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

        var refusedBy = kind == "refused by migrate" ? typeof(DatabaseSetupException) : typeof(InvalidDataException);
        Assert.IsType(refusedBy, await Record.ExceptionAsync(() => RestoreAsync(file)));

        Assert.Equal(Plenty - 1, await Stock());
        Assert.False(File.Exists(_db.File + ".bak"));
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

    [Fact]
    public async Task ARestore_EndsTheReminderOfAWipeStillOwed()
    {
        var backup = await BackupAsync();
        var reminder = _db.File + ".wipe-pending";
        await File.WriteAllTextAsync(reminder, "the rebuild was stopped before it ended\n", TestContext.Current.CancellationToken);

        await RestoreAsync(backup);

        Assert.False(File.Exists(reminder));
    }

    [Fact]
    public void ARestoreRefusedForLackOfRoom_IsShownInTheAdminsLanguage()
    {
        const string line = """{"level":"error","event":"refused","reason":"the copy to restore could not be rebuilt","code":"restore-wipe-room","folder":"/var/tmp","free":3,"need":120}""";
        var room = NodeMigrate.Refusal(line, "the copy to restore could not be rebuilt");
        var failed = NodeMigrate.Refusal("""{"event":"refused","code":"restore-wipe-failed"}""", "database is locked");
        // A copy that needs migrating is refused before the rebuild when its folder lacks the room for that
        var migrate = NodeMigrate.Refusal("""{"event":"refused","reason":"no room","code":"restore-room","folder":"/tmp","free":40,"need":316}""", "no room");
        var ui = CultureInfo.CurrentUICulture;
        try
        {
            CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("de");
            Assert.Equal("Die hochgeladene Sicherung konnte nicht neu aufgebaut werden: in /var/tmp sind 3 MB frei, nötig sind 120 MB. "
                + "Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.", NodeMigrate.RestoreText(room));
            Assert.StartsWith("Die hochgeladene Sicherung konnte nicht neu aufgebaut werden. Erneut", NodeMigrate.RestoreText(failed));
            Assert.Equal("Die hochgeladene Sicherung konnte nicht auf den aktuellen Stand gebracht werden: in /tmp sind 40 MB frei, "
                + "nötig sind 316 MB. Speicherplatz freigeben und erneut wiederherstellen. Die Daten in Verwendung wurden nicht geändert.",
                NodeMigrate.RestoreText(migrate));
        }
        finally { CultureInfo.CurrentUICulture = ui; }
        // The English reason for the log; other refusals keep the page's text with the reason
        Assert.Equal("the copy to restore could not be rebuilt", room.Message);
        Assert.Null(NodeMigrate.RestoreText(NodeMigrate.Refusal("""{"event":"refused","reason":"newer"}""", "newer")));
    }
}
