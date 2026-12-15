using InventoryStore.Application.Services;
using InventoryStore.App.Services;

namespace InventoryStore.App.Api;

/// <summary>
/// What makes Inventory Store an app on phones and tablets: the two manifests, in the language of the visitor,
/// and the version of the service worker. Open to everyone, because the browser asks for the manifest on the
/// login page too.
/// </summary>
public static class AppManifestEndpoints
{
    public static readonly string[] Paths = ["/manifest.webmanifest", "/terminal.webmanifest", "/Offline"];

    // Changes with every build, so a new build is a new service worker with a new cache, even without a new version.
    private static readonly string Build = typeof(AppManifestEndpoints).Assembly.ManifestModule.ModuleVersionId.ToString("N")[..8];

    /// <summary>The address of the service worker. A new version is a new address, which makes the browser replace it.</summary>
    public static string ServiceWorkerUrl(UpdateInfo info) => "/sw.js?v=" + Uri.EscapeDataString(info.CurrentVersion + "-" + Build);

    public static IEndpointRouteBuilder MapAppManifests(this IEndpointRouteBuilder endpoints)
    {
        // The link in the page asks with the sign-in cookie, so the language and the role are known.
        endpoints.MapGet("/manifest.webmanifest", (HttpContext context) =>
        {
            var user = context.User;
            var terminal = user.Identity?.IsAuthenticated != true
                           || user.IsInRole("Admin") || user.IsInRole("Manager") || user.IsInRole("Staff");
            return Answer(context, AppManifest.Main(terminal));
        });
        endpoints.MapGet("/terminal.webmanifest", (HttpContext context) => Answer(context, AppManifest.Terminal()));
        return endpoints;
    }

    private static IResult Answer(HttpContext context, AppManifest.Manifest manifest)
    {
        // Asked again on every visit, so a change of language reaches the installed app.
        context.Response.Headers.CacheControl = "no-cache";
        context.Response.Headers.Vary = "Cookie, Accept-Language";
        return Results.Text(AppManifest.Serialize(manifest), AppManifest.ContentType, System.Text.Encoding.UTF8);
    }
}
