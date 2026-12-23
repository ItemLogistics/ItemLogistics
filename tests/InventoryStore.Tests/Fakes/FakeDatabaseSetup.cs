using Microsoft.Data.Sqlite;

namespace InventoryStore.Tests.Fakes;

// Stands in for Node's migrate (server/src/db, tested in server/test/db-*.test.ts), so the C# tests run without Node: a new
// database gets schema/sqlite/current.sql.
public static class FakeDatabaseSetup
{
    public static readonly string CurrentSql = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "current.sql"));

    public static object? Run(SqliteConnection connection, string sql)
    {
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return command.ExecuteScalar();
    }
}
