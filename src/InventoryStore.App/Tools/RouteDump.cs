using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using InventoryStore.App.Utilities;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Infrastructure;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.AspNetCore.Mvc.RazorPages.Infrastructure;
using Microsoft.AspNetCore.Mvc.ViewFeatures;
using Microsoft.AspNetCore.Routing;

namespace InventoryStore.App.Tools;

// InventoryStore.App --dump-routes <file>: writes every endpoint and every Razor Pages handler to <file> and exits.
// JSON, one row per line, sorted by path (ordinal) and then method, so the same code always gives the same bytes.
// The host is built but never started: no port is bound, and no hosted service or ApplicationStarted callback (tunnel
// autostart) runs. The pipeline is built by hand so that UseEndpoints registers its endpoints. ConfigureServices and
// ConfigureApp still create the database and the keys, so run it with a temporary INVENTORYSTORE_DATA, as
// .forgejo/scripts/dump-routes.sh does. The list never goes to stdout, which carries the log.
internal static class RouteDump
{
    internal sealed record Row(string Method, string Path, string Kind, string Handler, string Auth, string[] Roles,
        bool Antiforgery, string? Group, string[] Aliases);

    internal static bool TryRun(string[] args, Func<string[], IHostBuilder> createHost,
        Action<IApplicationBuilder, Program.HttpsSettings, ProxyOptions> configureApp, Func<Program.HttpsSettings> disabledHttps)
    {
        var i = Array.IndexOf(args, "--dump-routes");
        if (i < 0) return false;
        if (i + 1 >= args.Length || args[i + 1].StartsWith('-'))
        {
            Console.Error.WriteLine("usage: InventoryStore.App --dump-routes <file>");
            Environment.ExitCode = 2;
            return true;
        }
        var target = Path.GetFullPath(args[i + 1]);
        // The host's command-line configuration must not see the two arguments. The content root is the app's folder,
        // as for the Linux and Windows services, so appsettings.json is found from any working directory.
        using var host = createHost(args.Where((_, k) => k != i && k != i + 1).ToArray())
            .UseContentRoot(AppContext.BaseDirectory).Build();
        var app = new ApplicationBuilder(host.Services);
        configureApp(app, disabledHttps(), ProxyOptions.Current);
        app.Build();

        var json = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        };
        var lines = Collect(host.Services).Select(r => JsonSerializer.Serialize(r, json));
        File.WriteAllText(target, "[\n" + string.Join(",\n", lines) + "\n]\n", new UTF8Encoding(false));
        return true;
    }

    static List<Row> Collect(IServiceProvider services)
    {
        var rows = new List<Row>();
        var endpoints = services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>().ToList();
        foreach (var e in endpoints.Where(e => e.Metadata.GetMetadata<PageActionDescriptor>() is null))
        {
            var md = e.Metadata;
            var (auth, roles) = Auth(md);
            var antiforgery = md.GetMetadata<IAntiforgeryMetadata>()?.RequiresValidation ?? false;
            var group = md.GetMetadata<IEndpointGroupNameMetadata>()?.EndpointGroupName;
            var mi = md.GetMetadata<MethodInfo>();
            var handler = mi is null ? e.DisplayName ?? "" : Handler(mi);
            foreach (var m in md.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? ["ANY"])
                rows.Add(new Row(m, PathOf(e), "minimal", handler, auth, roles, antiforgery, group, []));
        }

        // Each page answers at one or more routes (an Index page also at /X/Index): one row per handler, the shortest
        // route as the path and the others as aliases.
        var loader = services.GetRequiredService<PageLoader>();
        var pages = endpoints.Select(e => (Endpoint: e, Page: e.Metadata.GetMetadata<PageActionDescriptor>()))
            .Where(p => p.Page is not null).GroupBy(p => p.Page!.RelativePath, StringComparer.Ordinal);
        foreach (var page in pages)
        {
            var paths = page.Select(p => PathOf(p.Endpoint)).Distinct()
                .OrderBy(p => p.Length).ThenBy(p => p, StringComparer.Ordinal).ToArray();
            var (endpoint, descriptor) = page.First();
            var compiled = descriptor as CompiledPageActionDescriptor
                ?? loader.LoadAsync(descriptor!, endpoint.Metadata).GetAwaiter().GetResult();
            var (auth, roles) = Auth(compiled.EndpointMetadata);
            var filters = compiled.FilterDescriptors.Select(f => f.Filter).ToList();
            var validates = filters.Any(f => f is AutoValidateAntiforgeryTokenAttribute or ValidateAntiForgeryTokenAttribute)
                && !filters.Any(f => f is IgnoreAntiforgeryTokenAttribute);
            var type = TypeName(compiled.ModelTypeInfo ?? compiled.PageTypeInfo);
            // A page without handler methods still answers GET.
            var handlers = compiled.HandlerMethods.Count == 0
                ? new[] { ("GET", (string?)null, $"{type}.(no handler)") }
                : compiled.HandlerMethods.Select(h => (h.HttpMethod.ToUpperInvariant(), h.Name, Handler(h.MethodInfo))).ToArray();
            foreach (var (method, name, handler) in handlers)
                rows.Add(new Row(method, paths[0] + (name is null ? "" : $"?handler={name}"), "page", handler, auth, roles,
                    validates && method is not ("GET" or "HEAD"), null, paths[1..]));
        }
        return rows.OrderBy(r => r.Path, StringComparer.Ordinal).ThenBy(r => r.Method, StringComparer.Ordinal)
            .ThenBy(r => r.Handler, StringComparer.Ordinal).ToList();
    }

    static string PathOf(RouteEndpoint e) => "/" + (e.RoutePattern.RawText ?? "").TrimStart('/');

    // "anonymous" ([AllowAnonymous]), "cookie" (signed in; roles empty means any role) or "none" (no auth metadata;
    // API key and tray secret checks are endpoint filters or handler code, not metadata). Every attribute and policy
    // must pass, so the allowed roles are the intersection of each non-empty role list.
    static (string, string[]) Auth(IEnumerable<object> metadata)
    {
        var md = metadata.ToList();
        if (md.OfType<IAllowAnonymous>().Any()) return ("anonymous", []);
        var data = md.OfType<IAuthorizeData>().ToList();
        var policies = md.OfType<AuthorizationPolicy>().ToList();
        if (data.Count == 0 && policies.Count == 0) return ("none", []);
        IEnumerable<string>? roles = null;
        var lists = data.Where(d => !string.IsNullOrEmpty(d.Roles))
            .Select(d => d.Roles!.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
            .Concat(policies.SelectMany(p => p.Requirements.OfType<RolesAuthorizationRequirement>())
                .Select(r => r.AllowedRoles.ToArray()));
        foreach (var list in lists) roles = roles is null ? list : roles.Intersect(list);
        return ("cookie", (roles ?? []).Distinct().OrderBy(r => r, StringComparer.Ordinal).ToArray());
    }

    // A lambda's compiled name (<ConfigureApp>b__7_82) changes whenever another lambda is added, so a lambda is
    // recorded by the method it is written in: "Program.ConfigureApp". Named methods keep their name.
    static string Handler(MethodInfo mi)
    {
        var lambda = Regex.Match(mi.Name, "^<([^>]+)>");
        return $"{TypeName(mi.DeclaringType)}.{(lambda.Success ? lambda.Groups[1].Value : mi.Name)}";
    }

    static string TypeName(Type? type)
    {
        while (type is { DeclaringType: not null } && type.Name.StartsWith('<')) type = type.DeclaringType;
        var name = (type?.FullName ?? "?").Replace('+', '.');
        return name.StartsWith("InventoryStore.App.") ? name["InventoryStore.App.".Length..] : name;
    }
}
