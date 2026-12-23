namespace InventoryStore.Infrastructure.Data;

// Sets up the tables of the database file or brings them up to date: `server.mjs migrate` of the Node server (#65 step 4,
// server/src/db).
public interface IDatabaseSetup
{
    // Throws DatabaseSetupException with the reason when it refused. The file is as it was then.
    Task SetUpAsync(string file);
}

public sealed class DatabaseSetupException(string message) : Exception(message);
