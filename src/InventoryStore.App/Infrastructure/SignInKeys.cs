using InventoryStore.Infrastructure.Security;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;

namespace InventoryStore.App.Infrastructure;

/// <summary>
/// The keys that protect the sign-in cookies live in the data folder, so that sign-ins survive a restart and an
/// update. Before, the service kept them only in memory (it has no home folder it may write to), so every restart
/// signed everybody out. The data folder belongs to the service account alone.
/// They are not in the database backup made in the app (the .db file), so a restore on another computer only means
/// signing in again. The file backups of the whole data folder (update and nightly backup) do contain them; those
/// archives can be read by their owner only.
/// </summary>
internal static class SignInKeys
{
    internal static IDataProtectionBuilder AddSignInKeys(this IServiceCollection services, string dataFolder)
    {
        var folder = new DirectoryInfo(Path.Combine(dataFolder, SignInKeyFolder.Name));

        // Runs once at the start, before the keys are read. A problem is logged, it never stops the app.
        services.AddOptions<KeyManagementOptions>().Configure<ILoggerFactory>((_, loggers) =>
            Prepare(folder, loggers.CreateLogger(typeof(SignInKeys))));

        // Without a name, sign-ins are tied to the folder the app runs from, and an update that moves it signs everybody out.
        return services.AddDataProtection().SetApplicationName("InventoryStore").PersistKeysToFileSystem(folder);
    }

    private static void Prepare(DirectoryInfo folder, ILogger logger)
    {
        try
        {
            if (!folder.Exists)
                Directory.CreateDirectory(folder.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "The folder for the sign-in keys could not be created: {Folder}", folder.FullName);
            return;
        }

        // The first start after the update finds the keys where ASP.NET kept them by default and copies them, so
        // nobody is signed out by the move.
        try
        {
            var old = SignInKeyFolder.DefaultFolder(Environment.GetEnvironmentVariable("LOCALAPPDATA"),
                Environment.GetEnvironmentVariable("HOME"));
            if (SignInKeyFolder.TakeOver(old, folder.FullName) is > 0 and var copied)
                logger.LogInformation("Took over {Count} sign-in key(s) from {Old}", copied, old);
        }
        catch (Exception ex)
        {
            // The only effect is that everybody signs in once more
            logger.LogWarning(ex, "The previous sign-in keys could not be taken over.");
        }
    }
}
