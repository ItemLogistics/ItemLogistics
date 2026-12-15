using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// "Scan several": a list sent again with its request id is booked once, also after a restart, because the id is saved
// with the bookings.
public class ScanRequestTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();
    private readonly string _folder = Directory.CreateTempSubdirectory("scan-").FullName;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        // A backup needs a user to be accepted
        await _db.Use<AppDbContext>(async db => { db.Users.Add(new User { Username = "alex", PasswordHash = "x" }); await db.SaveChangesAsync(); });
    }

    public async ValueTask DisposeAsync()
    {
        await _db.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

    private static Task<ScanMoveResultDto> Move(StockDatabase db, int item, string id, int quantity = 1, string to = "Anna", int user = 1) =>
        db.Use<IMoveService, ScanMoveResultDto>(s => s.MoveAsync(new ScanMoveDto(id, [new ScanMoveRowDto(item, quantity)], To: to), user, "alex"));

    private static Task<ScanMoveResultDto?> Find(StockDatabase db, string id, int user = 1) =>
        db.Use<IMoveService, ScanMoveResultDto?>(s => s.FindAsync(id, user));

    private Task<int> Drill(string name = "Drill") => _db.AddAsync(new ReusableItem { Name = name, Quantity = 10, Location = "Shelf A" });
    private async Task<int> Out(StockDatabase db, int item) => (await db.ItemAsync<ReusableItem>(item)).CheckedOutCount;
    // The booked lists, without the discarded ones
    private Task<List<string>> Saved() => _db.Read(db => db.ScanRequests.Where(r => !r.Discarded).OrderBy(r => r.Id).Select(r => r.RequestId).ToListAsync());

    [Fact]
    public async Task AfterARestart_SendAgain_GetsTheSavedAnswer_AndBooksNothing()
    {
        var drill = await Drill();
        var saw = await Drill("Saw");
        var kit = new KitItem { Name = "Install kit" };
        kit.Components.Add(new KitComponent { ComponentItemId = saw, Quantity = 1 });
        var kitId = await _db.AddAsync(kit);
        await _db.Use<IKitService, KitActionResultDto>(s => s.CheckOutKitAsync(new KitActionDto(kitId, 1, "Bea"), 1, "alex"));

        var first = await Move(_db, drill, "lost-1", quantity: 2);
        var kitBack = await Move(_db, saw, "lost-2", to: "");
        Assert.Single(kitBack.KitsBack);

        // A new process on the same database: nothing of the first one is in memory
        var restarted = new StockDatabase(_db.File);
        try
        {
            await restarted.InitializeAsync();
            var again = await Move(restarted, drill, "lost-1", quantity: 2);
            var kitAgain = await Move(restarted, saw, "lost-2", to: "");

            Assert.Equal(first.Rows, again.Rows);
            Assert.Equal(kitBack.KitsBack, kitAgain.KitsBack);
            Assert.Equal(2, Assert.Single(await _db.Read(db => db.CheckoutRecords.Where(r => r.InventoryItemId == drill).ToListAsync())).Quantity);
            Assert.Equal(2, await Out(restarted, drill));
            Assert.Empty(restarted.Messages.Sent);    // no push, no webhook: nothing happened

            // Asking gives the saved answer, but only to the same user
            Assert.Equal(kitBack.KitsBack, (await Find(restarted, "lost-2"))!.KitsBack);
            Assert.Null(await Find(restarted, "lost-2", user: 2));
            Assert.Null(await Find(restarted, "never-sent"));

            // Another user's list with the same id is another list
            await Move(restarted, drill, "lost-1", to: "Cem", user: 2);
            Assert.Equal(3, await Out(restarted, drill));
            Assert.Empty(await _db.DifferencesAsync());
        }
        finally { await restarted.DisposeAsync(); }
    }

    [Fact]
    public async Task ParallelDuplicates_WaitForTheFirst_AndSoDoesAsking()
    {
        var drill = await Drill();

        // Another stock change keeps the bookings waiting
        var hold = new TaskCompletionSource();
        var other = _db.Use<IStockTransaction, int>(t => t.RunAsync(async () => { await hold.Task; return 0; }));
        List<Task<ScanMoveResultDto>> moves;
        Task<ScanMoveResultDto?> asked;
        bool askedEarly, movedEarly;
        try
        {
            moves = Enumerable.Range(0, 6).Select(_ => Move(_db, drill, "twice", quantity: 2)).ToList();
            asked = Find(_db, "twice");
            await Task.Delay(300, TestContext.Current.CancellationToken);
            askedEarly = asked.IsCompleted;
            movedEarly = moves.Any(m => m.IsCompleted);
        }
        finally
        {
            // Released also when this test fails, or every other stock change would wait for ever
            hold.SetResult();
            await other;
        }
        Assert.False(askedEarly, "Asking must wait for the booking that is still running");
        Assert.False(movedEarly);
        Assert.All(await Task.WhenAll(moves), r => Assert.Equal(1, r.Rows));
        Assert.Equal(1, (await asked)!.Rows);
        Assert.Equal(2, await Out(_db, drill));
        Assert.Equal(["twice"], await Saved());

        // A refused list is not saved, so it can be sent again
        await Assert.ThrowsAsync<ScanRowException>(() => Move(_db, drill, "too-many", quantity: 99));
        Assert.Null(await Find(_db, "too-many"));
        Assert.Equal(["twice"], await Saved());
    }

    [Fact]
    public async Task AskedAndNotBooked_TheListIsDiscarded_AndALateRequestBooksNothing()
    {
        var drill = await Drill();

        // Discard asks first: not booked. The request reaches the server only now (slow network): it is refused.
        Assert.Null(await Find(_db, "late"));
        var late = await Assert.ThrowsAsync<ScanDiscardedException>(() => Move(_db, drill, "late"));
        Assert.Equal("This list was discarded.", late.Message);
        Assert.Equal(0, await Out(_db, drill));
        Assert.Null(await Find(_db, "late"));
        Assert.Empty(await Saved());

        // Also after a restart
        var restarted = new StockDatabase(_db.File);
        try
        {
            await restarted.InitializeAsync();
            await Assert.ThrowsAsync<ScanDiscardedException>(() => Move(restarted, drill, "late"));
        }
        finally { await restarted.DisposeAsync(); }

        // Brought back with Undo, the page sends it with a new id, as nothing was saved: that one books, once
        Assert.Equal(1, (await Move(_db, drill, "late-new")).Rows);
        Assert.Equal(1, (await Move(_db, drill, "late-new")).Rows);
        Assert.Equal(1, await Out(_db, drill));
        await Assert.ThrowsAsync<ScanDiscardedException>(() => Move(_db, drill, "late"));
        Assert.Equal(1, await Out(_db, drill));
        Assert.Equal(["late-new"], await Saved());
        await Move(_db, drill, "late-back", to: "");
        Assert.Equal(0, await Out(_db, drill));

        // Only the list of this user: another user's list with the same id books
        await Move(_db, drill, "late", user: 2);
        Assert.Equal(1, await Out(_db, drill));

        // A booked list stays booked when asked, and sending it again books nothing
        await Move(_db, drill, "booked");
        Assert.Equal(1, (await Find(_db, "booked"))!.Rows);
        Assert.Equal(1, (await Move(_db, drill, "booked")).Rows);
        Assert.Equal(2, await Out(_db, drill));
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task AskingWhileTheBookingWaits_EitherFindsItBooked_OrTheBookingIsRefused()
    {
        for (var round = 0; round < 2; round++)
        {
            var drill = await Drill($"Drill {round}");
            var id = $"race-{round}";

            // Both wait for another stock change; in round 1 the booking is on its way first
            var hold = new TaskCompletionSource();
            var other = _db.Use<IStockTransaction, int>(t => t.RunAsync(async () => { await hold.Task; return 0; }));
            Task<ScanMoveResultDto?> asked;
            Task<ScanMoveResultDto> moved;
            try
            {
                if (round == 0)
                {
                    asked = Find(_db, id);
                    await Task.Delay(100, TestContext.Current.CancellationToken);
                    moved = Move(_db, drill, id);
                }
                else
                {
                    moved = Move(_db, drill, id);
                    await Task.Delay(100, TestContext.Current.CancellationToken);
                    asked = Find(_db, id);
                }
                await Task.Delay(100, TestContext.Current.CancellationToken);
            }
            finally
            {
                hold.SetResult();
                await other;
            }

            var answer = await asked;
            if (answer is null)
            {
                await Assert.ThrowsAsync<ScanDiscardedException>(() => moved);
                Assert.Equal(0, await Out(_db, drill));
            }
            else
            {
                Assert.Equal(1, (await moved).Rows);
                Assert.Equal(1, await Out(_db, drill));
            }
            // A booking that was on its way when asked is waited for
            if (round == 1) Assert.NotNull(answer);
        }
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task RequestsOlderThan30Days_AreForgottenOnTheNextBooking()
    {
        var drill = await Drill();
        var start = new DateTimeOffset(2026, 1, 1, 8, 0, 0, TimeSpan.Zero);

        _db.Clock.Now = start;
        await Move(_db, drill, "old");
        _db.Clock.Now = start.AddDays(29);
        await Move(_db, drill, "younger");
        _db.Clock.Now = start.Add(MoveService.Keep).AddMinutes(1);
        await Move(_db, drill, "new");

        Assert.Equal(["younger", "new"], await Saved());
        Assert.Null(await Find(_db, "old"));
        Assert.NotNull(await Find(_db, "younger"));
    }

    [Fact]
    public async Task ARestore_BringsBackTheRequestsOfTheBackup_WithTheirBookings()
    {
        var drill = await Drill();
        await Move(_db, drill, "before");
        var backup = Path.Combine(_folder, "backup.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
        await Move(_db, drill, "after");
        Assert.Equal(2, await Out(_db, drill));

        await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));

        // The booking of "after" is gone with the restore, so sending it again books it again; "before" stays booked
        Assert.Equal(1, await Out(_db, drill));
        Assert.Equal(["before"], await Saved());
        await Move(_db, drill, "before");
        Assert.Equal(1, await Out(_db, drill));
        await Move(_db, drill, "after");
        Assert.Equal(2, await Out(_db, drill));
        Assert.Empty(await _db.DifferencesAsync());
    }

    [Fact]
    public async Task ABackupFromBeforeTheTable_CanBeRestored()
    {
        var drill = await Drill();
        await Move(_db, drill, "first");
        var backup = Path.Combine(_folder, "old.db");
        await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
        await using (var connection = new SqliteConnection($"Data Source={backup};Pooling=False"))
        {
            await connection.OpenAsync(TestContext.Current.CancellationToken);
            await using var drop = connection.CreateCommand();
            drop.CommandText = "DROP TABLE ScanRequests";
            await drop.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
        }

        await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));

        Assert.Empty(await Saved());
        await Move(_db, drill, "second");
        Assert.Equal(["second"], await Saved());
        Assert.Equal(2, await Out(_db, drill));
    }

    [Fact]
    public void TheTitleOfABatchPush_CountsPieces_LikeItsLines()
    {
        var pushes = new[] { new ItemPush(PushKind.CheckOut, "Cable tester", "Grp", 2), new ItemPush(PushKind.CheckOut, "Laptop", "Grp", 2) };
        Assert.Equal(("4 Items Checked Out", "arrow_up"), BatchPush.Title(pushes));
        Assert.Equal("3 Items Checked Out or Returned",
            BatchPush.Title([new ItemPush(PushKind.CheckOut, "Drill", "Anna", 1), new ItemPush(PushKind.CheckIn, "Saw", "Ben", 2)]).Title);
        Assert.Equal("5 Items Returned", BatchPush.Title([new ItemPush(PushKind.CheckIn, "Saw", "Ben", 5), new ItemPush(PushKind.CheckIn, "Saw", "Cem", 0)]).Title);
    }
}
