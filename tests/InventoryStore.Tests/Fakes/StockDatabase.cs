using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Infrastructure.Extensions;
using InventoryStore.Infrastructure.Repositories;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests.Fakes;

// A real SQLite file with the app's own services. Every call gets its own scope, like a request.
public sealed class StockDatabase : IAsyncLifetime
{
    public string File { get; }
    private readonly ServiceProvider _services;
    private readonly bool _ownsFile;

    public RecordingMessages Messages { get; } = new();
    public FailureSwitch Failure { get; } = new();
    public MovableClock Clock { get; } = new();

    // file: the database of another StockDatabase, as the app finds it after a restart. That one deletes it. queue: the
    // messages go into the app's queue table (QueuedMessages, #65 step 6) instead of to Messages.
    public StockDatabase(string? file = null, bool queue = false)
    {
        _ownsFile = file is null;
        File = file ?? Path.Combine(Path.GetTempPath(), $"stock-{Guid.NewGuid():N}.db");
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddInfrastructure($"Data Source={File}");
        if (!queue) services.AddSingleton<IWebhookService>(Messages).AddSingleton<INtfyService>(Messages);
        services.AddSingleton<IAppTimeZone>(new FixedZoneClock("UTC"));
        services.AddSingleton<IHostingMode, SelfHosted>();
        services.AddSingleton(Failure);
        services.AddScoped<IActivityLogRepository, BreakableActivityLog>();
        services.AddSingleton<TimeProvider>(Clock);
        services.AddSingleton<IDatabaseSetup, FakeDatabaseSetup>();
        _services = services.BuildServiceProvider();
    }

    // As the app's start leaves it (Node's migrate): WAL and the tables of schema/sqlite/current.sql, unless the file has
    // tables already (a restart of the app).
    public async ValueTask InitializeAsync()
    {
        await using var connection = new SqliteConnection($"Data Source={File};Pooling=False");
        await connection.OpenAsync();
        FakeDatabaseSetup.Run(connection, "PRAGMA journal_mode = WAL");
        if ((long)FakeDatabaseSetup.Run(connection, "SELECT count(*) FROM sqlite_master WHERE type = 'table'")! == 0) FakeDatabaseSetup.Apply(connection, onlyMissing: false);
    }

    public async ValueTask DisposeAsync()
    {
        await _services.DisposeAsync();
        SqliteConnection.ClearAllPools();
        if (!_ownsFile) return;
        foreach (var file in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(File) + "*")) System.IO.File.Delete(file);
    }

    public async Task<TResult> Use<T, TResult>(Func<T, Task<TResult>> work) where T : notnull
    {
        await using var scope = _services.CreateAsyncScope();
        return await work(scope.ServiceProvider.GetRequiredService<T>());
    }

    public Task Use<T>(Func<T, Task> work) where T : notnull =>
        Use<T, bool>(async service => { await work(service); return true; });

    public Task<TResult> Read<TResult>(Func<AppDbContext, Task<TResult>> query) => Use(query);

    public async Task<int> AddAsync(InventoryItem item)
    {
        await Use<AppDbContext>(async db => { db.InventoryItems.Add(item); await db.SaveChangesAsync(); });
        return item.Id;
    }

    public async Task<T> ItemAsync<T>(int id) where T : InventoryItem =>
        (T)(await Read(async db => await db.InventoryItems.FindAsync(id)))!;

    public Task<List<string>> DifferencesAsync() => Read(StockCounterCheck.FindDifferencesAsync);

    public class FailureSwitch { public bool On { get; set; } }

    // The time of the system, unless the test sets another
    public class MovableClock : TimeProvider
    {
        public DateTimeOffset? Now { get; set; }
        public override DateTimeOffset GetUtcNow() => Now ?? base.GetUtcNow();
    }

    // The activity log is written last, so failing here means that record and counter were already written.
    private class BreakableActivityLog(AppDbContext context, FailureSwitch failure)
        : ActivityLogRepository(context), IActivityLogRepository
    {
        public new Task<ActivityLog> CreateAsync(ActivityLog log) =>
            failure.On ? throw new IOException("disk full") : base.CreateAsync(log);
    }
}
