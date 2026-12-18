using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// The EF model must match the tables Node's migrations make (schema/sqlite/current.sql, #65 step 4), or EF reads and
// writes columns that are not there. A changed entity needs a migration in server/src/db/migrations, then
// cd server && npm run schema. Compared by structure (columns, foreign keys, EF's indexes), not by text, so that a newer
// EF that writes its script another way does not fail here; the text is compared in server/test.
public class SchemaTests
{
    [Fact]
    public void TheModel_IsWhatTheMigrationsMake()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite("Data Source=:memory:").Options;
        using var context = new AppDbContext(options);
        using var ef = Open(context.Database.GenerateCreateScript());
        using var node = Open(FakeDatabaseSetup.CurrentSql);
        foreach (var (type, name, table, sql) in Objects(ef))
        {
            var shape = type == "table"
                ? $"SELECT name, type, \"notnull\", dflt_value, pk, hidden FROM pragma_table_xinfo('{name}');"
                  + $"SELECT \"table\", \"from\", \"to\", on_update, on_delete FROM pragma_foreign_key_list('{name}')"
                : $"SELECT \"unique\", '{table}' FROM pragma_index_list('{table}') WHERE name = '{name}';"
                  + $"SELECT name, \"desc\", coll FROM pragma_index_xinfo('{name}') WHERE key = 1";
            var (expected, actual) = (Read(ef, shape), Read(node, shape));
            Assert.True(expected == actual, $"{type} {name} differs from schema/sqlite/current.sql.\nEF: {sql}\nEF: {expected}\nNode: {actual}");
        }
    }

    private static SqliteConnection Open(string sql)
    {
        var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        FakeDatabaseSetup.Run(connection, sql);
        return connection;
    }

    private static List<(string, string, string, string)> Objects(SqliteConnection db)
    {
        using var command = db.CreateCommand();
        command.CommandText = "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite%'";
        using var reader = command.ExecuteReader();
        var found = new List<(string, string, string, string)>();
        while (reader.Read()) found.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        return found;
    }

    // Every row of every result, one line each
    private static string Read(SqliteConnection db, string sql)
    {
        using var command = db.CreateCommand();
        command.CommandText = sql;
        using var reader = command.ExecuteReader();
        var lines = new List<string>();
        do
            while (reader.Read())
                lines.Add(string.Join("|", Enumerable.Range(0, reader.FieldCount).Select(i => reader.IsDBNull(i) ? "null" : reader.GetValue(i))));
        while (reader.NextResult());
        return string.Join("\n", lines);
    }
}
