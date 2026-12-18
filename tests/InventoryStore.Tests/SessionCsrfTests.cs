using System.Buffers.Text;
using System.Security.Cryptography;
using InventoryStore.App.Infrastructure;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests;

// The antiforgery token bound to the sign-in (#65 step 5): masking, which requests need it, and where it may come from.
public class SessionCsrfTests
{
    private static readonly string Raw = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
    private readonly SessionCsrf _csrf = new();

    // "POST /path Role": signed in with the "csrf" claim when a role is named; the endpoint has no metadata unless given.
    private static DefaultHttpContext At(string request, string? header = null, string? form = null, string? raw = null, params object[] metadata)
    {
        var (parts, context) = (request.Split(' '), new DefaultHttpContext { Response = { Body = new MemoryStream() } });
        (context.Request.Method, context.Request.Path, context.Request.Headers[SessionCsrf.HeaderName]) = (parts[0], parts[1], header);
        if (parts.Length > 2)
            context.User = new(new System.Security.Claims.ClaimsIdentity([new(SessionCsrf.ClaimType, raw ?? Raw), new(System.Security.Claims.ClaimTypes.Role, parts[2])], "inv_session"));
        if (form is not null) // not seekable, like a body from Kestrel
            (context.Request.ContentType, context.Request.Body) = ("application/x-www-form-urlencoded", System.IO.Pipelines.PipeReader.Create(new MemoryStream(System.Text.Encoding.UTF8.GetBytes(form))).AsStream());
        context.SetEndpoint(new Microsoft.AspNetCore.Routing.RouteEndpoint(_ => Task.CompletedTask, Microsoft.AspNetCore.Routing.Patterns.RoutePatternFactory.Parse(parts[1]), 0, new(metadata), null));
        return context;
    }
    private string Token(string? raw = null) => _csrf.GetAndStoreTokens(At("GET / Staff", raw: raw)).RequestToken!;

    [Fact]
    public async Task EachRenderIsMaskedAnewAndCountsInTheHeaderOrTheFieldOfItsOwnSignInOnly()
    {
        var tokens = Enumerable.Range(0, 3).Select(_ => Token()).ToList();
        Assert.Equal(3, tokens.Distinct().Count());
        Assert.All(tokens.Select(t => Base64Url.DecodeFromChars(t)), m => Assert.Equal(Raw, Base64Url.EncodeToString(m[32..].Select((b, i) => (byte)(b ^ m[i])).ToArray())));
        Assert.True(await _csrf.IsRequestValidAsync(At("POST /api/x Staff", tokens[0])));
        Assert.True(await _csrf.IsRequestValidAsync(At("POST /api/x Staff", form: $"{SessionCsrf.FieldName}={tokens[1]}")));
        // Another sign-in's token, none, broken or short ones, the raw token itself: refused, without an exception
        foreach (var wrong in new[] { Token(Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32))), null, "x", tokens[2][..85], tokens[2] + "A", "!" + tokens[2][1..], Raw })
            Assert.False(await _csrf.IsRequestValidAsync(At("POST /api/x Staff", wrong)));
        Assert.False(await _csrf.IsRequestValidAsync(At("POST /api/x Staff", tokens[2], raw: "short")));
        await Assert.ThrowsAsync<Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException>(() => _csrf.ValidateRequestAsync(At("POST /api/x Staff")));
        // X-Frame-Options only when the page set none (Public: ALLOWALL); never cached
        var pages = new[] { At("GET /Public"), At("GET /") };
        (pages[0].Response.Headers.XFrameOptions, pages[0].Response.Headers.CacheControl) = ("ALLOWALL", "public, max-age=60");
        foreach (var page in pages) _csrf.GetAndStoreTokens(page);
        Assert.Equal(new[] { "ALLOWALL|no-cache, no-store|no-cache", "SAMEORIGIN|no-cache, no-store|no-cache" },
            pages.Select(p => $"{p.Response.Headers.XFrameOptions}|{p.Response.Headers.CacheControl}|{p.Response.Headers.Pragma}"));
    }

    [Fact]
    public async Task TheDoubleSubmitCookieCountsOnlyWithoutSignInOnAnEndpointWithoutAuthorize()
    {
        var login = At("GET /Auth/Login");
        var (token, cookie) = (_csrf.GetAndStoreTokens(login).RequestToken, login.Response.Headers.SetCookie.ToString());
        Assert.Matches("^inv_csrf=[A-Za-z0-9_-]{43}; path=/; samesite=lax; httponly$", cookie);
        HttpContext Back(string request, params object[] metadata) { var c = At(request, token, metadata: metadata); c.Request.Headers.Cookie = cookie.Split(';')[0]; return c; }
        Assert.Equal((true, false, false), (await _csrf.IsRequestValidAsync(Back("POST /Auth/Login")),
            await _csrf.IsRequestValidAsync(Back("POST /api/x", new Microsoft.AspNetCore.Authorization.AuthorizeAttribute())), await _csrf.IsRequestValidAsync(Back("POST /Auth/Login Staff"))));
    }

    [Fact]
    public async Task CheckApiRefusesEveryUnsafeRequestToAMatchedEndpointThatIsNoPageWith400()
    {
        // Fail-closed, signed in or not: none of these endpoints has [Authorize] metadata. An anonymous Logout is checked too,
        // or a sibling site's form post deletes the cookie. scan/move is exempt only for a user its handler refuses.
        Assert.All(["POST /api/inventory/checkout Staff", "DELETE /api/clients/1 Viewer", "POST /Auth/Logout Viewer", "POST /Auth/Logout", "POST /api/scan/move Staff"],
            (string r) => Assert.True(SessionCsrf.Requires(At(r)), r));
        Assert.All(["POST /api/scan/move Viewer", "POST /api/v1/consumables/1/consume Admin", "POST /api/local/reset-admin Admin", "GET /api/x Staff",
            "HEAD /api/x Staff", "OPTIONS /api/x Staff", "TRACE /api/x Staff"], (string r) => Assert.False(SessionCsrf.Requires(At(r)), r));
        Assert.False(SessionCsrf.Requires(At("POST /Settings Admin", metadata: new Microsoft.AspNetCore.Mvc.RazorPages.PageActionDescriptor()))); // the page filter's
        Assert.False(SessionCsrf.Requires(new DefaultHttpContext { Request = { Method = "POST" }, User = At("GET / Staff").User })); // no endpoint matched
        var (refused, form, seen) = (At("POST /api/x Staff", form: "returnUrl=%2F"), $"{SessionCsrf.FieldName}={Token()}&returnUrl=%2FInventory", "");
        await SessionCsrf.CheckApi(refused, _ => throw new InvalidOperationException("the handler ran"));
        Assert.Equal((400, null, 0L), (refused.Response.StatusCode, refused.Response.ContentType, refused.Response.Body.Length));
        // A form token is read from a buffered body that is rewound, so a forwarded route (Logout) still gets all of it
        await SessionCsrf.CheckApi(At("POST /Auth/Logout Staff", form: form), async c => seen = await new StreamReader(c.Request.Body).ReadToEndAsync());
        Assert.Equal(form, seen);
    }

    [Fact]
    public void ProgramRegistersSessionCsrfAsTheAntiforgery()
    {
        var (data, services) = (Directory.CreateTempSubdirectory("csrf-").FullName, new ServiceCollection());
        Environment.SetEnvironmentVariable("INVENTORYSTORE_DATA", data); // ConfigureServices makes the data folder and its keys
        typeof(SessionCsrf).Assembly.GetType("InventoryStore.App.Program")!.GetMethod("ConfigureServices", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.Invoke(null, [services]);
        Environment.SetEnvironmentVariable("INVENTORYSTORE_DATA", null);
        Directory.Delete(data, recursive: true);
        Assert.IsType<SessionCsrf>(services.BuildServiceProvider().GetService<Microsoft.AspNetCore.Antiforgery.IAntiforgery>());
    }
}
