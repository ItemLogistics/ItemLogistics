using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using InventoryStore.Infrastructure.Security;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;

namespace InventoryStore.App.Infrastructure;

/// <summary>
/// The keys that protect the sign-in cookies live in the data folder, so that sign-ins survive a restart and an
/// update. Before, the Linux service kept them only in memory (it has no home folder it may write to), so every
/// restart signed everybody out, and Windows kept them in the profile of the service account.
/// They are not in the database backup made in the app (the .db file), so a restore on another computer only means
/// signing in again. The file backups of the whole data folder on Linux (update and nightly backup) do contain them;
/// those archives can be read by their owner only.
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
        var builder = services.AddDataProtection().SetApplicationName("InventoryStore").PersistKeysToFileSystem(folder);
        // On Windows every user of the computer may read the data folder (the tray reads its secret there), so the
        // keys are encrypted for the account that runs the app (the service: SYSTEM), not for the whole machine.
        // On Linux the data folder belongs to the service account alone.
        if (OperatingSystem.IsWindows()) builder.ProtectKeysWithDpapi(protectToLocalMachine: false);
        return builder;
    }

    private static void Prepare(DirectoryInfo folder, ILogger logger)
    {
        try
        {
            if (OperatingSystem.IsWindows()) folder.Create();
            else if (!folder.Exists)
                Directory.CreateDirectory(folder.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "The folder for the sign-in keys could not be created: {Folder}", folder.FullName);
            return;
        }

        if (OperatingSystem.IsWindows())
        {
            try { OnlyForTheApp(folder); }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "The access rights of the folder for the sign-in keys could not be set: {Folder}", folder.FullName);
            }
        }

        // The first start after the update finds the keys where ASP.NET kept them by default (on Windows in the
        // profile of the account, still encrypted for it) and copies them, so nobody is signed out by the move.
        try
        {
            var old = SignInKeyFolder.DefaultFolder(OperatingSystem.IsWindows(),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Environment.GetEnvironmentVariable("LOCALAPPDATA"), Environment.GetEnvironmentVariable("HOME"));
            if (SignInKeyFolder.TakeOver(old, folder.FullName) is > 0 and var copied)
                logger.LogInformation("Took over {Count} sign-in key(s) from {Old}", copied, old);
        }
        catch (Exception ex)
        {
            // The only effect is that everybody signs in once more
            logger.LogWarning(ex, "The previous sign-in keys could not be taken over.");
        }
    }

    // The data folder in ProgramData lets every user of the computer add files, and a planted key would let them
    // make a valid sign-in. Only SYSTEM, the administrators and the account that runs the app get in; nothing is
    // inherited. Set on every start, so a folder from an older version or changed by hand is put right.
    [SupportedOSPlatform("windows")]
    private static void OnlyForTheApp(DirectoryInfo folder)
    {
        var accounts = new List<SecurityIdentifier>
        {
            new(WellKnownSidType.LocalSystemSid, null),
            new(WellKnownSidType.BuiltinAdministratorsSid, null)
        };
        using (var self = WindowsIdentity.GetCurrent())
            if (self.User is { } user) accounts.Add(user);

        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        foreach (var account in accounts)
            security.AddAccessRule(new FileSystemAccessRule(account, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        folder.SetAccessControl(security);
    }
}
