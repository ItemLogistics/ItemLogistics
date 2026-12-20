namespace InventoryStore.Infrastructure.Data;

// Sets up the tables of a database file or brings them up to date: `server.mjs migrate` of the Node server (#65 step 4,
// server/src/db). forRestore: the uploaded copy of a restore, before it replaces the data.
public interface IDatabaseSetup
{
    // Throws DatabaseSetupException with the reason when it refused. The file is as it was then, but with forRestore it
    // may have been brought up to date and not rebuilt (its last step): the copy must not be used.
    Task SetUpAsync(string file, bool forRestore);
}

// Code and Details: the refused line's code and values (server/src/db/migrator.ts), for a text in the admin's language.
public sealed class DatabaseSetupException(string message, string? code = null, params object[] details) : Exception(message)
{
    public string? Code { get; } = code;
    public object[] Details { get; } = details;
}
