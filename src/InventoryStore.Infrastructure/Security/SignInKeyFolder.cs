namespace InventoryStore.Infrastructure.Security;

/// <summary>
/// The folder with the keys of the sign-in cookies, and taking over the keys from where ASP.NET kept them before
/// the keys moved into the data folder.
/// </summary>
public static class SignInKeyFolder
{
    public const string Name = "keys";

    /// <summary>
    /// Where ASP.NET keeps the keys when nothing is configured (simplified from its own search order).
    /// On Windows the local application data of the account; elsewhere LOCALAPPDATA if set, else HOME/.aspnet.
    /// </summary>
    public static string? DefaultFolder(bool windows, string? windowsLocalAppData, string? localAppDataVariable, string? home)
    {
        static string? Combine(string? root, params string[] parts) =>
            string.IsNullOrEmpty(root) ? null : Path.Combine([root, .. parts]);

        return windows
            ? Combine(windowsLocalAppData, "ASP.NET", "DataProtection-Keys")
            : Combine(localAppDataVariable, "ASP.NET", "DataProtection-Keys")
              ?? Combine(home, ".aspnet", "DataProtection-Keys");
    }

    /// <summary>
    /// Copies the keys of the old folder into the new one, but only while the new one has no key yet, so that the
    /// first start after the update signs nobody out. Nothing is deleted or overwritten. Returns how many were copied.
    /// The new folder must exist: it is created with its own permissions first.
    /// </summary>
    public static int TakeOver(string? oldFolder, string folder)
    {
        if (string.IsNullOrEmpty(oldFolder) || !Directory.Exists(oldFolder)) return 0;
        if (Directory.EnumerateFiles(folder, "key-*.xml").Any()) return 0;

        var copied = 0;
        foreach (var key in Directory.EnumerateFiles(oldFolder, "key-*.xml"))
        {
            File.Copy(key, Path.Combine(folder, Path.GetFileName(key)), overwrite: false);
            copied++;
        }
        return copied;
    }
}
