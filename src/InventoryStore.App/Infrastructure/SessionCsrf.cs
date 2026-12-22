using System.Buffers.Text;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;

namespace InventoryStore.App.Infrastructure;

/// <summary>The antiforgery token (#65 step 5), in place of ASP.NET's: signed in, the sign-in's "csrf" claim (Node derives
/// it from the session token, nothing usable is stored); not signed in, the cookie inv_csrf, only on an endpoint without
/// [Authorize], so a cookie tossed by a sibling site never passes a signed-in route. Masked per render.</summary>
public sealed class SessionCsrf : IAntiforgery
{
    public const string ClaimType = "csrf", CookieName = "inv_csrf", FieldName = "__RequestVerificationToken", HeaderName = "RequestVerificationToken";

    public AntiforgeryTokenSet GetTokens(HttpContext context) => new((Raw(context) ?? context.Items[CookieName] as byte[]) is { } raw
        ? Mask(raw, RandomNumberGenerator.GetBytes(32)) : "", null, FieldName, HeaderName);
    public AntiforgeryTokenSet GetAndStoreTokens(HttpContext context) { SetCookieTokenAndHeader(context); return GetTokens(context); }
    public Task<bool> IsRequestValidAsync(HttpContext context) => IsValidAsync(context, rewind: false);
    public async Task ValidateRequestAsync(HttpContext context) { if (!await IsRequestValidAsync(context)) throw new AntiforgeryValidationException("No valid token."); }

    // As DefaultAntiforgery: X-Frame-Options only when the page set none (no .NET page sets one now), and never cached.
    public void SetCookieTokenAndHeader(HttpContext context)
    {
        if (context.Response.HasStarted) return;
        if (!SignedIn(context) && !Authorized(context) && Raw(context) is null && context.Items[CookieName] is null)
            context.Response.Cookies.Append(CookieName, Base64Url.EncodeToString((byte[])(context.Items[CookieName] = RandomNumberGenerator.GetBytes(32))!),
                new() { HttpOnly = true, SameSite = SameSiteMode.Lax, Secure = context.Request.IsHttps, Path = "/" });
        var headers = context.Response.Headers;
        if (headers.XFrameOptions.Count == 0) headers.XFrameOptions = "SAMEORIGIN";
        if (!Microsoft.Net.Http.Headers.CacheControlHeaderValue.TryParse(headers.CacheControl.ToString(), out var cache) || !cache.NoCache || !cache.NoStore)
            headers.CacheControl = "no-cache, no-store";
        if (!string.Equals(headers.Pragma.FirstOrDefault(), "no-cache", StringComparison.OrdinalIgnoreCase)) headers.Pragma = "no-cache";
    }

    /// <summary>Right after UseAuthorization: 400 with no body when Requires holds and the token is missing or wrong. When
    /// Node did not answer the sign-in check (the only failure), the challenge's 503 instead: a sign-out is tried again.</summary>
    public static async Task CheckApi(HttpContext context, RequestDelegate next)
    {
        if (!Requires(context)) await next(context);
        else if (context.Items.ContainsKey(Node.NodeSessionHandler.AwayKey)) await context.ChallengeAsync();
        else if (!await IsValidAsync(context, rewind: true)) context.Response.StatusCode = StatusCodes.Status400BadRequest;
        else await next(context);
    }

    /// <summary>Fail-closed: an unsafe request to a matched endpoint that is not a page, signed in or not (an anonymous Logout
    /// would otherwise let a sibling site delete the cookie), except /api/v1 (API key), /api/local (local secret), and
    /// scan/move for a user who may not book (Node refuses before anything, modules/stock/scan-routes.ts).</summary>
    public static bool Requires(HttpContext context) =>
        context.GetEndpoint() is { } endpoint && Requires(context.Request.Method, context.Request.Path, endpoint)
        && !((endpoint as RouteEndpoint)?.RoutePattern.RawText == "/api/scan/move" && !((string[])["Admin", "Manager", "Staff"]).Any(context.User.IsInRole));
    /// <summary>The same rule for a route, whoever is signed in (Tools/RouteDump).</summary>
    public static bool Requires(string method, PathString path, Endpoint endpoint) => !Safe(method)
        && endpoint.Metadata.GetMetadata<Microsoft.AspNetCore.Mvc.RazorPages.PageActionDescriptor>() is null
        && !path.StartsWithSegments("/api/v1") && !path.StartsWithSegments("/api/local");

    // The form is read only without the header. CheckApi buffers it and rewinds, so a forwarded route (Logout) still
    // gets the whole body; a page reads its form anyway, and an upload must not be buffered twice.
    static async Task<bool> IsValidAsync(HttpContext context, bool rewind)
    {
        if (Safe(context.Request.Method)) return true;
        if (Raw(context) is not { } raw) return false;
        string? token = context.Request.Headers[HeaderName];
        if (string.IsNullOrEmpty(token) && context.Request.HasFormContentType)
            try { if (rewind) context.Request.EnableBuffering(); token = (await context.Request.ReadFormAsync(context.RequestAborted))[FieldName]; }
            catch (Exception e) when (e is InvalidDataException or IOException) { return false; }
            finally { if (rewind) context.Request.Body.Position = 0; }
        return Decode(token, 64) is { } masked
            && CryptographicOperations.FixedTimeEquals(masked[32..].Select((b, i) => (byte)(b ^ masked[i])).ToArray(), raw);
    }

    static bool Safe(string method) => HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method) || HttpMethods.IsTrace(method);
    static bool SignedIn(HttpContext context) => context.User.Identities.Any(i => i.IsAuthenticated);
    static bool Authorized(HttpContext context) =>
        context.GetEndpoint()?.Metadata.GetMetadata<Microsoft.AspNetCore.Authorization.IAuthorizeData>() is not null;
    // Signed in: the claim or nothing (fail-closed); otherwise the cookie, and only on an endpoint without [Authorize].
    static byte[]? Raw(HttpContext context) => SignedIn(context) ? Decode(context.User.FindFirst(ClaimType)?.Value, 32)
        : Authorized(context) ? null : Decode(context.Request.Cookies[CookieName], 32);
    // Exactly that many bytes in base64url without padding (32: 43 characters, 64: 86), or null; never an exception.
    static byte[]? Decode(string? text, int length) =>
        text?.Length == (length * 4 + 2) / 3 && Base64Url.IsValid(text, out var n) && n == length ? Base64Url.DecodeFromChars(text) : null;
    // base64url(pad ‖ pad XOR raw): 86 characters
    static string Mask(byte[] raw, byte[] pad) => Base64Url.EncodeToString([.. pad, .. pad.Select((p, i) => (byte)(p ^ raw[i]))]);
}
