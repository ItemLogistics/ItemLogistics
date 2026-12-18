using InventoryStore.Infrastructure.Data;
using Microsoft.Data.Sqlite;

namespace InventoryStore.Tests.Fakes;

// Stands in for Node's migrate (server/src/db, tested in server/test/db-*.test.ts), so the C# tests run without Node. A new
// database gets schema/sqlite/current.sql; a restored backup gets the tables it lacks and a location row for every location
// its items use, as m0001 does. A file with a table RefusedByMigrate is refused, as migrate refuses what it cannot set up.
public sealed class FakeDatabaseSetup : IDatabaseSetup
{
    public static readonly string CurrentSql = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "current.sql"));

    public static void Apply(SqliteConnection connection, bool onlyMissing) => Run(connection, onlyMissing
        ? CurrentSql.Replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ").Replace("INDEX \"", "INDEX IF NOT EXISTS \"")
            .Replace("INSERT INTO", "INSERT OR IGNORE INTO")
        : CurrentSql);

    public static object? Run(SqliteConnection connection, string sql)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }

    public async Task SetUpAsync(string file, bool forRestore)
    {
        await using var connection = new SqliteConnection($"Data Source={file};Pooling=False");
        await connection.OpenAsync();
        if ((long)Run(connection, "SELECT count(*) FROM sqlite_master WHERE name = 'RefusedByMigrate'")! > 0)
            throw new DatabaseSetupException("the file has a table RefusedByMigrate");
        Apply(connection, onlyMissing: true);
        Run(connection, @"INSERT INTO Locations (Name) SELECT DISTINCT Location FROM InventoryItems
            WHERE TRIM(Location) <> '' AND Location NOT IN (SELECT Name FROM Locations) ORDER BY Location");
    }
}
