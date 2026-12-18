using InventoryStore.App.Services;

namespace InventoryStore.App.Api;

/// <summary>
/// What makes Inventory Store an app on phones and tablets: the version of the service worker, and the paths that stay
/// open before setup. The two manifests, in the language of the visitor, are answered by the Node server since #65 step
/// 3g (server/src/modules/app-manifest); they are open to everyone, because the browser asks for them on the login page
/// too.
/// </summary>
public static class AppManifestEndpoints
{
    public static readonly string[] Paths = ["/manifest.webmanifest", "/terminal.webmanifest", "/Offline"];

    // Changes with every build, so a new build is a new service worker with a new cache, even without a new version.
    private static readonly string Build = typeof(AppManifestEndpoints).Assembly.ManifestModule.ModuleVersionId.ToString("N")[..8];

    /// <summary>The address of the service worker. A new version is a new address, which makes the browser replace it.</summary>
    public static string ServiceWorkerUrl(UpdateInfo info) => "/sw.js?v=" + Uri.EscapeDataString(info.CurrentVersion + "-" + Build);
}
