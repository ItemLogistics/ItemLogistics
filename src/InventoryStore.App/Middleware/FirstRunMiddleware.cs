using InventoryStore.App.Api;
using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.App.Middleware;

public class FirstRunMiddleware
{
    private readonly RequestDelegate _next;

    public FirstRunMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, IUserAuthService authService)
    {
        var path = context.Request.Path.Value ?? string.Empty;
        var isSetupPath = path.StartsWith("/Auth/Setup", StringComparison.OrdinalIgnoreCase);
        var isStaticFile = path.StartsWith("/css", StringComparison.OrdinalIgnoreCase)
                        || path.StartsWith("/js", StringComparison.OrdinalIgnoreCase)
                        || path.StartsWith("/lib", StringComparison.OrdinalIgnoreCase)
                        || path.StartsWith("/i18n/", StringComparison.OrdinalIgnoreCase)
                        || path.EndsWith(".ico", StringComparison.OrdinalIgnoreCase);

        // The manifests and the offline page are the same before the setup: the service worker keeps the offline page.
        var isAppFile = AppManifestEndpoints.Paths.Any(p => path.Equals(p, StringComparison.OrdinalIgnoreCase));

        if (!isSetupPath && !isStaticFile && !isAppFile && !HealthEndpoints.IsHealthRequest(context.Request.Path)
            && await authService.IsSetupRequiredAsync())
        {
            context.Response.Redirect("/Auth/Setup");
            return;
        }

        await _next(context);
    }
}
