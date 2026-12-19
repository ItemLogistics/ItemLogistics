using System.Globalization;
using System.Security.Claims;
using System.Text.RegularExpressions;
using InventoryStore.App.Extensions;
using InventoryStore.Application.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace InventoryStore.App.Node;

/// <summary>The sign-in of a request (#65 step 5): a session Node keeps in the database behind the cookie inv_session, checked
/// (and renewed) by one call to Node. An old .AspNetCore.Cookies sign-in is swapped for the session derived from its value
/// (the bridge). While Node does not answer nobody is signed out: what needs a sign-in answers 503.</summary>
internal sealed partial class NodeSessionHandler(Microsoft.Extensions.Options.IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger,
    System.Text.Encodings.Web.UrlEncoder encoder, NodeSessions sessions) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "inv_session";
    // For a sign-in, sign-out or restore in the same request: the token it is signed in with, every token its cookies map
    // to, and the names of its old cookies (Node ends and deletes them, so nothing bridged here outlives them).
    public const string TokenKey = "inv_session.token", TokensKey = "inv_session.tokens", OldKey = "inv_session.old";
    // Set when Node did not answer the check: the token check gives way to the challenge's 503 (SessionCsrf.CheckApi).
    public const string AwayKey = "inv_session.away";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Anything that is not a token counts as absent and costs no call.
        var token = Request.Cookies[SchemeName] is { } value && Token().IsMatch(value) ? value : null;
        var old = new ChunkingCookieManager().GetRequestCookie(Context, ".AspNetCore.Cookies");
        var derived = string.IsNullOrEmpty(old) ? null : BridgeToken(old);
        Context.Items[TokensKey] = new[] { token, derived }.OfType<string>().ToArray();
        Context.Items[OldKey] = Request.Cookies.Keys.Where(name => OldName().IsMatch(name)).Take(32).ToArray();
        var reply = token is null ? null : await sessions.CheckAsync(token);
        if (token is not null && reply is null) return NodeAway();
        if (reply?.Body is { } signedIn) return SignedInAs(signedIn, token!);
        return derived is null ? AuthenticateResult.NoResult() : await BridgeAsync(derived);
    }

    // The old ticket (claims as SignInCookie wrote them) read with the keys of the data folder; Node checks it further.
    private async Task<AuthenticateResult> BridgeAsync(string token)
    {
        var old = await Context.AuthenticateAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        if (old is not { Succeeded: true, Principal: { } ticket, Properties: { IssuedUtc: { } issued, ExpiresUtc: { } expires } times }
            || !int.TryParse(ticket.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            || ticket.FindFirstValue(ClaimsPrincipalExtensions.UsernameClaimType) is not { } username)
            return AuthenticateResult.NoResult();
        var reply = await sessions.BridgeAsync(token, userId, username, ticket.FindFirstValue("stamp"), times.IsPersistent,
            Request.IsHttps, issued.ToUnixTimeMilliseconds(), expires.ToUnixTimeMilliseconds());
        if (reply is null) return NodeAway();
        if (reply.Body is not { } signedIn) return AuthenticateResult.NoResult();
        // The ticket of an account a restore removed, whose id a new account got: its session stays only as an ended row.
        if (ticket.FindFirstValue(SignInRules.AccountClaimType) is { } account && account != AccountKey(signedIn))
        {
            await sessions.EndAsync([token]);
            return AuthenticateResult.NoResult();
        }
        // After the page or Node's forwarded answer: a sign-in, a restore or Node's sign-out (which sets inv_session) wins.
        Response.OnStarting(() =>
        {
            if (!Response.Headers.SetCookie.Any(line => line?.StartsWith(SchemeName + "=", StringComparison.Ordinal) == true))
                foreach (var line in signedIn.SetCookie ?? []) Response.Headers.Append("Set-Cookie", line);
            return Task.CompletedTask;
        });
        return SignedInAs(signedIn, token);
    }

    private AuthenticateResult SignedInAs(SignedIn s, string token)
    {
        Context.Items[TokenKey] = token;
        var identity = new ClaimsIdentity([new(ClaimTypes.NameIdentifier, s.UserId.ToString(CultureInfo.InvariantCulture)),
            new(ClaimTypes.Name, s.Name), new(ClaimsPrincipalExtensions.UsernameClaimType, s.Username), new(ClaimTypes.Role, s.Role),
            new(SignInRules.AccountClaimType, AccountKey(s)), new("sid", s.Sid), new("csrf", s.Csrf),
            new("stay", s.Persistent ? "true" : "false")], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }

    // The only failure: HandleChallengeAsync answers 503 for it.
    private AuthenticateResult NodeAway() { Context.Items[AwayKey] = true; return AuthenticateResult.Fail("Node did not answer the sign-in check"); }

    /// <summary>From Users.CreatedAt as stored, read as EF reads it: Z or an offset gives UTC (NodeSessionHandlerTests).</summary>
    internal static string AccountKey(SignedIn s) =>
        SignInRules.AccountKey(s.UserId, DateTime.Parse(s.CreatedAt, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal));

    /// <summary>As Node's bridgeToken (server/src/signin/rules.ts): base64url of SHA-256("inv_session from " + value).</summary>
    internal static string BridgeToken(string old) => System.Buffers.Text.Base64Url.EncodeToString(
        System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("inv_session from " + old)));

    protected override async Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        if ((await HandleAuthenticateOnceSafeAsync()).Failure is not null)
        {
            (Response.StatusCode, Response.Headers.RetryAfter, Response.Headers.CacheControl, Response.ContentType) = (503, "5", "no-store", "text/plain; charset=utf-8");
            await Response.WriteAsync(T("Signing in is not possible just now. Try again in a minute."));
        }
        // A script cannot do anything with the login page; a person comes back to the page asked for after signing in.
        else if (Request.Path.StartsWithSegments("/api")) Response.StatusCode = StatusCodes.Status401Unauthorized;
        else Response.Redirect(BuildRedirectUri("/Auth/Login" + QueryString.Create("ReturnUrl", OriginalPathBase + OriginalPath + Request.QueryString)));
    }

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        if (Request.Path.StartsWithSegments("/api")) Response.StatusCode = StatusCodes.Status403Forbidden;
        else Response.Redirect("/Auth/Login");
        return Task.CompletedTask;
    }

    [GeneratedRegex(@"^[A-Za-z0-9_-]{43}\z")] private static partial Regex Token();
    [GeneratedRegex(@"^\.AspNetCore\.Cookies(C[0-9]+)?\z")] private static partial Regex OldName();
}
