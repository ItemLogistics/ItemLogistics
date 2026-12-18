namespace InventoryStore.Infrastructure.Data;

// Sets up the tables of a database file or brings them up to date: `server.mjs migrate` of the Node server (#65 step 4,
// server/src/db). forRestore: the uploaded copy of a restore, before it replaces the data.
public interface IDatabaseSetup
{
    // Throws DatabaseSetupException when the file was left as it was, with the reason.
    Task SetUpAsync(string file, bool forRestore);
}

public sealed class DatabaseSetupException(string message) : Exception(message);
