using System.Net;
using InventoryStore.Application.Localization;
using InventoryStore.Application.Services;
using Yarp.ReverseProxy.Forwarder;

namespace InventoryStore.App.Node;

/// <summary>
/// Sends the requests of the routes in NodeHostRules.Routes to the Node server, after the app has done everything a
/// request goes through before its handler: sign-in, language, first-run redirect, route match. Only while the mode is
/// on (Program.ConfigureApp). While Node is not ready, or does not answer, the route's .NET handler answers.
/// </summary>
internal sealed class NodeForwarding(RequestDelegate next, NodeServer node, IHttpForwarder forwarder, IWebHostEnvironment environment)
{
    // Node speaks HTTP/1.1 only. A Node that takes a request but sends nothing for 15 s is given up on (instead of the
    // default 100 s), and the .NET handler answers. The time counts from the last data that moved, not from the start
    // of the request, so a long answer that keeps flowing is not cut. Node is on the same computer and answers in
    // milliseconds; 15 s still leaves room for a busy database, and the visitor gets the .NET answer well before a
    // browser or a reverse proxy in front of the app gives up (nginx waits 60 s by default).
    private static readonly ForwarderRequestConfig Config = new()
    {
        Version = HttpVersion.Version11, VersionPolicy = HttpVersionPolicy.RequestVersionExact,
        ActivityTimeout = TimeSpan.FromSeconds(15),
    };

    private readonly IReadOnlyList<NodeRoute> _routes = NodeHostRules.Routes(environment.IsDevelopment());

    public async Task InvokeAsync(HttpContext context)
    {
        if (node.Target is { } target && (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText is { } pattern
            && NodeHostRules.IsForwarded(_routes, context.Request.Method, pattern))
        {
            var error = await forwarder.SendAsync(context, target.Prefix, NodeServer.Client, Config, new Transformer(target.Key, pattern));
            // Every listed route is a GET, so its .NET handler can still answer when Node could not.
            if (error == ForwarderError.None || context.Response.HasStarted || !HttpMethods.IsGet(context.Request.Method)) return;
            context.Response.Clear();
        }
        await next(context);
    }

    // Copies the request and the answer as they are (HttpTransformer.Empty), except: the path is rebuilt from the route
    // (NodeHostRules.CanonicalPath); the client's internal and proxy headers never reach Node, which gets the key, the
    // visitor's language and roles from the app instead; Node's internal headers never reach the client.
    private sealed class Transformer(string key, string pattern) : HttpTransformer
    {
        public override async ValueTask TransformRequestAsync(HttpContext context, HttpRequestMessage request,
            string destinationPrefix, CancellationToken cancel)
        {
            await base.TransformRequestAsync(context, request, destinationPrefix, cancel);
            foreach (var name in request.Headers.Select(h => h.Key).Where(NodeHostRules.IsKeptFromNode).ToList())
                request.Headers.Remove(name);
            request.RequestUri = new Uri(destinationPrefix.TrimEnd('/')
                + NodeHostRules.CanonicalPath(pattern, context.Request.RouteValues) + context.Request.QueryString);
            request.Headers.Add(NodeHostRules.KeyHeader, key);
            request.Headers.Add(NodeHostRules.CultureHeader, Texts.Current.Code);
            if (context.User.Identity?.IsAuthenticated == true) // only the app reads the sign-in until #65 step 5; as IsInRole
                request.Headers.TryAddWithoutValidation(NodeHostRules.RolesHeader,
                    string.Join(',', context.User.Identities.SelectMany(i => i.FindAll(i.RoleClaimType)).Select(c => c.Value)));
        }

        public override async ValueTask<bool> TransformResponseAsync(HttpContext context, HttpResponseMessage? response,
            CancellationToken cancel)
        {
            var proxied = await base.TransformResponseAsync(context, response, cancel);
            foreach (var name in context.Response.Headers.Keys.Where(NodeHostRules.IsInternal).ToList())
                context.Response.Headers.Remove(name);
            return proxied;
        }
    }
}
