using System.Buffers.Text;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using InventoryStore.App.Api;
using InventoryStore.App.Extensions;
using InventoryStore.App.Infrastructure;
using InventoryStore.App.Services;
using InventoryStore.Application.Localization;
using InventoryStore.Application.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc.ViewFeatures;

namespace InventoryStore.App.Node;

/// <summary>The frame of every Razor page comes from Node (#65 step 8d, server/src/pages/layout-route.ts): _Layout.cshtml
/// writes Node's head, the page's body, Node's tail, the page's Scripts section and Node's end, so the page's body never
/// goes to Node. The shell context is what only this app knows (server/src/pages/context.ts): the sign-in's names,
/// account and token claim, the update, the service worker's address, the cached time zone and the zone it resolves to,
/// the client's address, scheme and host, the request id and the year. A page Node answers gets it as the header X-Internal-Shell
/// (NodeForwarding), a Razor page's frame in the body of POST /internal/layout, 3 s at most.</summary>
internal sealed class NodeShell(NodeServer node, IAntiforgery antiforgery, ILogger<NodeShell> logger)
{
    public const string Header = "X-Internal-Shell";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>The shell context of the request, version 1.</summary>
    public static object Context(HttpContext http)
    {
        var (request, user, services) = (http.Request, http.User, http.RequestServices);
        var update = services.GetRequiredService<UpdateInfo>();
        // The language links come back here, without the messages in the old language (server/src/pages/layout/nav.ts languageLinks)
        var query = QueryString.Create(request.Query.Where(q => q.Key is not ("success" or "error" or "importResult" or "imported" or "problem")));
        return new
        {
            v = 1, path = (request.PathBase + request.Path).Value ?? "", returnUrl = Uri.EscapeDataString(request.PathBase + request.Path + query),
            https = request.IsHttps, host = request.Host.Value ?? "", client = http.Connection.RemoteIpAddress?.ToString() ?? "",
            trace = http.TraceIdentifier, year = DateTime.Now.Year, tz = services.GetRequiredService<AppTimeZone>().Id,
            zone = Utilities.TimeZones.IanaId(services.GetRequiredService<AppTimeZone>().Zone),
            sw = AppManifestEndpoints.ServiceWorkerUrl(update),
            update = update.HasUpdate ? new { version = update.LatestVersion ?? "", url = update.ReleaseUrl ?? "" } : null,
            user = user.Identity?.IsAuthenticated == true ? new
            {
                displayName = CultureInfo.CurrentCulture.TextInfo.ToTitleCase((user.Identity.Name ?? "").ToLower()), name = user.Identity.Name ?? "",
                account = user.AccountKey(), csrf = user.FindFirst(SessionCsrf.ClaimType)?.Value ?? "",
            } : null,
        };
    }

    /// <summary>The header's value: base64url of the context's UTF-8 JSON.</summary>
    public static string Encode(HttpContext http) => Base64Url.EncodeToString(JsonSerializer.SerializeToUtf8Bytes(Context(http), Json));

    /// <summary>The roles of the sign-in as IsInRole reads them, separated by commas (the header X-Internal-Roles).</summary>
    public static string Roles(ClaimsPrincipal user) => string.Join(',', user.Identities.SelectMany(i => i.FindAll(i.RoleClaimType)).Select(c => c.Value));

    /// <summary>Who is signed in, with the login name and never the display name (the header X-Internal-User).</summary>
    public static string User(ClaimsPrincipal user) => Base64Url.EncodeToString(JsonSerializer.SerializeToUtf8Bytes(
        new { id = user.GetIdentity().userId, user.GetIdentity().username, account = user.AccountKey() }));

    /// <summary>The frame of a Razor page around its title and active link; null when Node does not answer it.</summary>
    public async Task<LayoutParts?> PartsAsync(HttpContext http, ViewDataDictionary view)
    {
        if (node.Target is not { } target) return null; // NodeServer logs why Node is not ready
        var signedIn = http.User.Identity?.IsAuthenticated == true;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{target.Prefix}internal/layout")
        {
            Content = JsonContent.Create(new { shell = Context(http), title = view["Title"]?.ToString(), active = view["ActivePage"]?.ToString() }, options: Json),
        };
        request.Headers.Add(NodeHostRules.KeyHeader, target.Key);
        request.Headers.Add(NodeHostRules.CultureHeader, Texts.Current.Code);
        if (signedIn) request.Headers.TryAddWithoutValidation(NodeHostRules.RolesHeader, Roles(http.User));
        try
        {
            using var response = await NodeServer.Client.SendAsync(request, timeout.Token);
            if (response.StatusCode != HttpStatusCode.OK) return Failed($"status {(int)response.StatusCode}");
            if (await response.Content.ReadFromJsonAsync<LayoutParts>(Json, timeout.Token) is not { Head: not null, Tail: not null, End: not null } parts)
                return Failed("an answer of another shape");
            // The frame holds the sign-in's token: never cached, framed by this site only
            if (signedIn) antiforgery.SetCookieTokenAndHeader(http);
            return parts;
        }
        // The body is read after the headers: a connection that breaks in it is an IOException (HttpIOException)
        catch (Exception e) when (e is HttpRequestException or IOException or OperationCanceledException or JsonException)
        {
            return Failed(e is OperationCanceledException ? "no answer within 3 s" : e.GetType().Name);
        }
    }

    // One line per page that could not be framed: the reason only, never the shell context or Node's answer
    private LayoutParts? Failed(string reason)
    {
        logger.LogWarning("The page frame from Node failed: {Reason}", reason);
        return null;
    }
}

/// <summary>Node's frame: head up to the opening main, tail from its end through the frame's scripts, end.</summary>
public sealed record LayoutParts(string Head, string Tail, string End);
