using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InventoryStore.Application.Services;
using InventoryStore.Infrastructure.Data;

namespace InventoryStore.App.Node;

/// <summary>The sign-ins Node keeps in the database (#65 step 5, server/src/signin/internal-routes.ts), 3 s at most per call.
/// Null: Node did not do it (not ready, no answer in time, an error, a busy database); a refusal (204, 409) is an answer.</summary>
public sealed class NodeSessions(Func<NodeTarget?> target, HttpMessageInvoker client)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public Task<NodeReply?> CheckAsync(string token) => CallAsync("session/check", new { token });
    public Task<NodeReply?> EndAsync(string[] tokens) => CallAsync("session/end", new { tokens });
    public Task<NodeReply?> BridgeAsync(string token, int userId, string username, string? stamp, bool persistent, bool secure,
        long issued, long expires) => CallAsync("session/bridge", new { token, userId, username, stamp, persistent, secure, issued, expires });

    /// <summary>Signs in anew (true), ending what the request's cookies stood for (Items); false: account gone or changed.
    /// Between stock changes, which otherwise keep Node from the database under load (never called within one).</summary>
    public async Task<bool?> StartAsync(int userId, string username, bool stay, HttpContext http)
    {
        var reply = await StockTransaction.PauseAsync(() => CallAsync("session/start", new { userId, username, persistent = stay, secure = http.Request.IsHttps,
            replaces = http.Items[NodeSessionHandler.TokensKey], oldCookies = http.Items[NodeSessionHandler.OldKey] }));
        foreach (var line in reply?.Body?.SetCookie ?? []) http.Response.Headers.Append("Set-Cookie", line);
        return reply is null ? null : !reply.Refused;
    }

    /// <summary>The request's sign-in takes the account's stamp just written here, unless it changed again since. False:
    /// Node did not do it, so the stamp ends this sign-in at its next check. Between stock changes, as StartAsync.</summary>
    public async Task<bool> KeepAsync(HttpContext http, string? stamp) => http.Items[NodeSessionHandler.TokenKey] is not string token
        || stamp is null || await StockTransaction.PauseAsync(() => CallAsync("session/keep", new { token, stamp })) is not null;

    /// <summary>Holds Node's stock changes and its other DbAccess writes back (true) during a restore, or lets them go again (#65 step 10,
    /// server/src/routes/pause.ts). Without a running Node nothing is booked there, so there is nothing to hold.</summary>
    public async Task HoldNodeAsync(bool on)
    {
        if (target() is not null && await CallAsync("pause", new { on }) is null)
            throw new DatabaseSetupException($"Node did not confirm that its writes are {(on ? "held" : "released")}", "restore-not-paused");
    }

    private async Task<NodeReply?> CallAsync(string route, object body)
    {
        if (target() is not { } node) return null;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{node.Prefix}internal/{route}") { Content = JsonContent.Create(body, options: Json) };
        request.Headers.Add(NodeHostRules.KeyHeader, node.Key);
        try
        {
            using var response = await client.SendAsync(request, timeout.Token);
            return response.StatusCode switch
            {
                HttpStatusCode.OK => new(false, route is "session/keep" or "session/end" or "pause" ? null : await response.Content.ReadFromJsonAsync<SignedIn>(Json, timeout.Token)),
                HttpStatusCode.NoContent or HttpStatusCode.Conflict => new(true, null),
                _ => null,
            };
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException) { return null; }
    }
}

/// <summary>Node's answer: Refused for 204 or 409, else the sign-in (check, bridge) and the cookie lines (bridge, start).</summary>
public sealed record NodeReply(bool Refused, SignedIn? Body);

public sealed record SignedIn(string Sid, int UserId, string Username, string Name, string Role, string CreatedAt, bool Persistent,
    string Csrf, string[]? SetCookie);
