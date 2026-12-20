using System.Net.Http.Json;
using System.Text.Json;
using InventoryStore.App.Node;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Api;

// Wraps the two stock POSTs of /api/v1: Node checks the key, its rate and the module (POST /internal/apikey/check,
// server/src/modules/public-api/check.ts; #65 step 7h), the handler runs only on Node's yes, and exceptions become the
// standard error envelope. Never a cookie, so callers are never redirected to the login page.
internal sealed class PublicApiFilter(NodeServer node) : IEndpointFilter
{
    internal const string KeyNameItem = "api.keyName";

    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        var sp   = http.RequestServices;

        var answer = await AskAsync(http.Request);
        if (answer.Name is null)
        {
            if (answer.Body is null)
            {
                http.Response.Headers.CacheControl = "no-store";
                return Results.Text("Node server unavailable", statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            if (answer.RetryAfter is not null) http.Response.Headers.RetryAfter = answer.RetryAfter;
            return Results.Content(answer.Body, "application/json; charset=utf-8", statusCode: answer.Status);
        }
        http.Items[KeyNameItem] = answer.Name;

        try
        {
            return await next(context);
        }
        catch (InsufficientQuantityException ex)
        {
            return PublicApi.Error(StatusCodes.Status409Conflict, "INSUFFICIENT_QUANTITY",
                $"Only {ex.Available} in stock. Cannot consume {ex.Requested}.", ex.Requested, ex.Available);
        }
        catch (KeyNotFoundException)
        {
            return PublicApi.Error(StatusCodes.Status404NotFound, "ITEM_NOT_FOUND", "No item with that id or SKU exists.");
        }
        catch (InvalidOperationException ex)
        {
            return PublicApi.Error(StatusCodes.Status409Conflict, "CONFLICT", ex.Message);
        }
        catch (Exception ex)
        {
            sp.GetRequiredService<ILoggerFactory>().CreateLogger("PublicApi")
                .LogError(ex, "Unhandled error in Public API request {Path}", http.Request.Path);
            return PublicApi.Error(StatusCodes.Status500InternalServerError, "INTERNAL_ERROR",
                "Something went wrong on the server. Check the server log.");
        }
    }

    // The key as the client sent it (X-Api-Key joined with ",", as .NET reads a repeated header), 2 s at most.
    private async Task<CheckAnswer> AskAsync(HttpRequest client)
    {
        if (node.Target is not { } target) return CheckAnswer.Unavailable;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{target.Prefix}internal/apikey/check")
        {
            Content = JsonContent.Create(new { apiKey = client.Headers["X-Api-Key"].ToString(), authorization = client.Headers.Authorization.ToString() }),
        };
        request.Headers.Add(NodeHostRules.KeyHeader, target.Key);
        try
        {
            using var response = await NodeServer.Client.SendAsync(request, timeout.Token);
            var body = await response.Content.ReadAsStringAsync(timeout.Token);
            return CheckAnswer.Decide((int)response.StatusCode, response.Content.Headers.ContentType?.MediaType, body,
                response.Headers.RetryAfter?.Delta is { } wait ? ((int)wait.TotalSeconds).ToString(System.Globalization.CultureInfo.InvariantCulture) : null);
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException) { return CheckAnswer.Unavailable; }
    }
}

/// <summary>
/// Node's answer to the key check, fail closed (#65 decision 55): Name set only for status 200, application/json and an object
/// with "ok": true and a string "name" (the handler runs); Body set for a refusal (401, 403, 404 or 429, application/json, the
/// v1 envelope), passed to the client as it is, with Retry-After for 429; anything else neither (503, the handler never runs).
/// </summary>
internal sealed record CheckAnswer(string? Name, int Status, string? Body, string? RetryAfter)
{
    internal static readonly CheckAnswer Unavailable = new(null, StatusCodes.Status503ServiceUnavailable, null, null);

    internal static CheckAnswer Decide(int status, string? mediaType, string body, string? retryAfter)
    {
        if (mediaType != "application/json") return Unavailable;
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return Unavailable;
            if (status == StatusCodes.Status200OK)
                return root.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True
                    && root.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String
                    ? new(name.GetString(), status, null, null) : Unavailable;
            var refusal = status is 401 or 403 or 404 or 429 && root.TryGetProperty("error", out var error)
                && error.ValueKind == JsonValueKind.Object
                && error.TryGetProperty("code", out var code) && code.ValueKind == JsonValueKind.String
                && error.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.String;
            return refusal && (status != 429 || retryAfter is not null) ? new(null, status, body, status == 429 ? retryAfter : null) : Unavailable;
        }
        catch (JsonException) { return Unavailable; }
    }
}
