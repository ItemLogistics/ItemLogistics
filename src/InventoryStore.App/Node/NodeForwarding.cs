using System.Net;
using InventoryStore.Application.Localization;
using InventoryStore.Application.Services;
using Microsoft.AspNetCore.Http.Features;
using Yarp.ReverseProxy.Forwarder;

namespace InventoryStore.App.Node;

/// <summary>
/// Sends the requests of the routes in NodeHostRules.Routes to the Node server, after the app has done everything a
/// request goes through before its handler: sign-in, language, first-run redirect, route match. Since #65 step 3g these
/// routes have no .NET handler, only the stand-in of MapRoutes: while Node is not ready, or does not answer, it answers
/// 503.
/// </summary>
internal sealed class NodeForwarding(RequestDelegate next, NodeServer node, IHttpForwarder forwarder, IWebHostEnvironment environment)
{
    // Node speaks HTTP/1.1 only. A Node that takes a request but sends nothing for 15 s is given up on (instead of the
    // default 100 s), and the 503 answers. The time counts from the last data that moved, not from the start of the
    // request, so a long answer that keeps flowing is not cut. Node is on the same computer and answers in milliseconds;
    // 15 s still leaves room for a busy database, and the visitor gets the 503 well before a browser or a reverse proxy
    // in front of the app gives up (nginx waits 60 s by default).
    private static readonly ForwarderRequestConfig Config = new()
    {
        Version = HttpVersion.Version11, VersionPolicy = HttpVersionPolicy.RequestVersionExact,
        ActivityTimeout = TimeSpan.FromSeconds(15),
    };

    // For the upload of a route (NodeUpload): Node sends nothing while it works on the file
    private static readonly ForwarderRequestConfig UploadConfig = Config with { ActivityTimeout = TimeSpan.FromMinutes(20) };

    private readonly IReadOnlyList<NodeRoute> _routes = NodeHostRules.Routes(environment.IsDevelopment());

    /// <summary>
    /// The .NET endpoint of each route Node answers. It is needed: the app matches the route, signs in and checks it (roles as
    /// [Authorize]) before InvokeAsync forwards it, and Node's path is rebuilt from the route. While Node cannot answer, it
    /// answers a 503 that nothing keeps (Node's /i18n/ answers are kept for a year). The pages answer 503 then too (their
    /// frame is Node's, NodeShell), as do the texts of the scripts, the language switch, the manifests, sign-out, the Test
    /// buttons, the webhook list, add and delete, the vendors, costs, valuation and forecast; the error page, the rest of
    /// the API and the static files still work. Roles "*": any signed-in visitor, as a plain [Authorize].
    /// </summary>
    public static void MapRoutes(IEndpointRouteBuilder endpoints, bool development)
    {
        foreach (var route in NodeHostRules.Routes(development))
            endpoints.MapMethods(route.Pattern, [route.Method], (HttpResponse response) =>
            {
                response.Headers.CacheControl = "no-store";
                return Results.Text("Node server unavailable", statusCode: StatusCodes.Status503ServiceUnavailable);
            }).WithMetadata(route.Roles switch
            {
                null => [],
                "*" => [new Microsoft.AspNetCore.Authorization.AuthorizeAttribute()],
                var roles => [new Microsoft.AspNetCore.Authorization.AuthorizeAttribute { Roles = roles }],
            });
    }

    public async Task InvokeAsync(HttpContext context)
    {
        if (node.Target is { } target && (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText is { } pattern
            && NodeHostRules.Forwarded(_routes, context.Request.Method, pattern) is { } route)
        {
            var upload = route.Upload is { } u && u.Handler.Equals(context.Request.Query["handler"].FirstOrDefault(), StringComparison.OrdinalIgnoreCase)
                && u.Roles.Split(',').Any(context.User.IsInRole) ? u : null;
            // The limit can no longer be set once something has begun to read the body: then the usual one stays
            if (upload is not null && context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size)
                size.MaxRequestBodySize = upload.MaxBody;
            var error = await forwarder.SendAsync(context, target.Prefix, NodeServer.Client, upload is null ? Config : UploadConfig, new Transformer(target.Key, route));
            // Nothing sent yet: what Node may have set is cleared, and the stand-in answers 503.
            if (error == ForwarderError.None || context.Response.HasStarted) return;
            context.Response.Clear();
            // Unless the client's body was refused (over MaxRequestBodySize: 413, or badly framed): its status, empty, as
            // the body binding of a .NET handler answered it. That is the client's fault, not Node's.
            if (error == ForwarderError.RequestBodyClient && BadRequest(context.Features.Get<IForwarderErrorFeature>()?.Exception) is { } bad)
            {
                context.Response.StatusCode = bad.StatusCode;
                return;
            }
        }
        await next(context);
    }

    private static BadHttpRequestException? BadRequest(Exception? error) => error switch
    {
        null => null,
        BadHttpRequestException bad => bad,
        AggregateException all => all.InnerExceptions.Select(BadRequest).FirstOrDefault(e => e is not null),
        _ => BadRequest(error.InnerException),
    };

    // Copies the request and the answer as they are (HttpTransformer.Empty), except: the path is rebuilt from the route
    // (NodeHostRules.CanonicalPath, an alias's from its main pattern); the client's internal and proxy headers never reach
    // Node, which gets the key, the visitor's language and roles from the app instead, and on a page the shell context
    // (#65 step 8d); Node's internal headers never reach the client.
    private sealed class Transformer(string key, NodeRoute route) : HttpTransformer
    {
        public override async ValueTask TransformRequestAsync(HttpContext context, HttpRequestMessage request,
            string destinationPrefix, CancellationToken cancel)
        {
            await base.TransformRequestAsync(context, request, destinationPrefix, cancel);
            foreach (var name in request.Headers.Select(h => h.Key).Where(NodeHostRules.IsKeptFromNode).ToList())
                request.Headers.Remove(name);
            request.RequestUri = new Uri(destinationPrefix.TrimEnd('/')
                + NodeHostRules.CanonicalPath(route.Target, context.Request.RouteValues) + context.Request.QueryString);
            // A repeated key header as .NET reads it (StringValues.ToString(): no empties, joined by ',')
            foreach (var name in (string[])["X-Api-Key", "Authorization"])
                if (context.Request.Headers[name] is { Count: > 1 } value && request.Headers.Remove(name))
                    request.Headers.TryAddWithoutValidation(name, value.ToString());
            request.Headers.Add(NodeHostRules.KeyHeader, key);
            request.Headers.Add(NodeHostRules.CultureHeader, Texts.Current.Code);
            // The monotonic clock, in ns: 12 s after it (or after an upload) Node books nothing, so never after the 503 of Config (guard.ts)
            request.Headers.Add("X-Internal-Sent", $"{System.Diagnostics.Stopwatch.GetTimestamp()}");
            if (context.User.Identity?.IsAuthenticated == true) // the roles the app's sign-in check gave, as IsInRole, and who it is
            {
                request.Headers.TryAddWithoutValidation(NodeHostRules.RolesHeader, NodeShell.Roles(context.User));
                request.Headers.TryAddWithoutValidation(NodeHostRules.UserHeader, NodeShell.User(context.User));
            }
            if (route.Shell) request.Headers.TryAddWithoutValidation(NodeShell.Header, NodeShell.Encode(context));
        }

        public override async ValueTask<bool> TransformResponseAsync(HttpContext context, HttpResponseMessage? response,
            CancellationToken cancel)
        {
            var proxied = await base.TransformResponseAsync(context, response, cancel);
            // What the app keeps in memory and Node changed, separated by commas: the stored time zone is read again, a running
            // tunnel is stopped before the answer goes on (tunnels were switched off), and the notice about a newer version goes
            // (the update check was switched off)
            foreach (var what in context.Response.Headers["X-Internal-Reload"].ToString().Split(',', StringSplitOptions.TrimEntries))
                if (what == "timezone") context.RequestServices.GetRequiredService<Services.AppTimeZone>().Reload();
                else if (what == "tunnels") await context.RequestServices.GetRequiredService<Services.TunnelService>().StopAsync();
                else if (what == "updates") context.RequestServices.GetRequiredService<Services.UpdateCheckService>().Forget();
            foreach (var name in context.Response.Headers.Keys.Where(NodeHostRules.IsInternal).ToList())
                context.Response.Headers.Remove(name);
            return proxied;
        }
    }
}
