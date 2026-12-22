using System.Net;
using System.Security.Claims;
using System.Text.Json;
using InventoryStore.App.Node;
using InventoryStore.Application.Services;
using InventoryStore.Tests.Fakes;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests;

// The sign-in asked of Node (#65 step 5): what the handler makes of Node's answers, and what it asks. Node is a fake.
public class NodeSessionHandlerTests
{
    private const string Token = "Zm9vYmFyLWJhei1xdXV4LTAxMjM0NTY3ODktX19fX18";
    private static readonly SignedIn Sam = new("ab12", 7, "sam", "Sam Smith", "Staff", "2026-03-01 08:30:00.25", true, "c5rf", ["inv_session=bridged; path=/"]);
    private readonly List<(string Route, JsonElement Body)> _calls = [];
    private readonly Starting _response = new();
    private Func<string, HttpStatusCode> _answer = route => route == "bridge" ? HttpStatusCode.OK : HttpStatusCode.NoContent;

    private HttpContext Request(string cookie = "", string path = "/Inventory")
    {
        var services = new ServiceCollection().AddLogging().AddSingleton(new NodeSessions(() => new NodeTarget("http://node/", "k", 1), new HttpMessageInvoker(new FakeNode(this))));
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddAuthentication(NodeSessionHandler.SchemeName).AddScheme<AuthenticationSchemeOptions, NodeSessionHandler>(NodeSessionHandler.SchemeName, null).AddCookie();
        var http = new DefaultHttpContext { RequestServices = services.BuildServiceProvider() };
        http.Features.Set<IHttpResponseFeature>(_response);
        (http.Request.Scheme, http.Request.Host, http.Request.Path, http.Request.QueryString, http.Request.Headers.Cookie, http.Response.Body) = ("http", new HostString("shop.test"), path, new QueryString("?q=1"), cookie, new MemoryStream());
        return http;
    }

    // An old sign-in as SignInCookie wrote it before step 5, with the keys of this request.
    private static string OldCookie(HttpContext http, string account) => http.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptionsMonitor<
        Microsoft.AspNetCore.Authentication.Cookies.CookieAuthenticationOptions>>().Get("Cookies").TicketDataFormat.Protect(new(new(new ClaimsIdentity([new(ClaimTypes.NameIdentifier, "7"),
        new("username", "sam"), new("stamp", "S1"), new(SignInRules.AccountClaimType, account)], "Cookies")), new() { IssuedUtc = DateTimeOffset.UtcNow, ExpiresUtc = DateTimeOffset.UtcNow.AddHours(8) }, "Cookies"));

    [Fact]
    public async Task ACountedSession_GivesTheClaimsOfTheApp()
    {
        _answer = _ => HttpStatusCode.OK;
        var http = Request($"inv_session={Token}");
        var user = (await http.AuthenticateAsync()).Principal!;
        Assert.Equal(["7", "Sam Smith", "sam", "Staff", "ab12", "c5rf", "true", NodeSessionHandler.AccountKey(Sam)],
            new[] { ClaimTypes.NameIdentifier, ClaimTypes.Name, "username", ClaimTypes.Role, "sid", "csrf", "stay", "account" }.Select(user.FindFirstValue));
        Assert.Equal(("check", $$"""{"token":"{{Token}}"}""", Token), (_calls.Single().Route, _calls[0].Body.GetRawText(), http.Items[NodeSessionHandler.TokenKey]));
    }

    [Theory]
    [InlineData("", "/Inventory", 0)]
    [InlineData("inv_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "/Inventory", 0)] // not a token: no call
    [InlineData("inv_session=" + Token, "/api/items", 1)] // Node refuses it
    public async Task WithoutASession_APageSendsToTheLogin_AndAScriptGets401Or403(string cookie, string path, int calls)
    {
        var http = Request(cookie, path);
        Assert.True((await http.AuthenticateAsync()).None);
        await http.ChallengeAsync();
        Assert.Equal(calls == 0 ? (302, "http://shop.test/Auth/Login?ReturnUrl=%2FInventory%3Fq%3D1") : (401, null), (_response.StatusCode, (string?)_response.Headers.Location));
        await Request(cookie, path).ForbidAsync();
        Assert.Equal(calls == 0 ? (302, "/Auth/Login") : (403, null), (_response.StatusCode, (string?)_response.Headers.Location));
        Assert.Equal(calls, _calls.Count); // a refusal needs no sign-in check
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable)] // a busy database
    [InlineData(HttpStatusCode.RequestTimeout)] // the fake waits until the handler gives up after 3 s
    public async Task WhileNodeDoesNotAnswer_NobodyIsSignedOut_AndA503AsksToTryAgain(HttpStatusCode answer)
    {
        _answer = _ => answer;
        await Request($"inv_session={Token}", "/api/items").ChallengeAsync();
        Assert.Equal((503, "5", 0), (_response.StatusCode, (string?)_response.Headers.RetryAfter, _response.Headers.SetCookie.Count));
    }

    [Theory]
    [InlineData(true, null, "inv_session=bridged; path=/")]
    [InlineData(true, "inv_session=new; path=/", "inv_session=new; path=/")] // a sign-in or sign-out in the same request wins
    [InlineData(false, null, "")] // the ticket of another account under the same id (a restore gave the id away again)
    public async Task AnOldCookie_IsSwappedForTheSessionDerivedFromIt(bool sameAccount, string? setByThePage, string sent)
    {
        var http = Request();
        var old = OldCookie(http, sameAccount ? NodeSessionHandler.AccountKey(Sam) : "7-1");
        http.Request.Headers.Cookie = $"inv_session={Token}; .AspNetCore.Cookies={old}";
        Assert.Equal(sameAccount, (await http.AuthenticateAsync()).Succeeded);
        var bridge = _calls[1].Body;
        Assert.Equal(("check", "bridge", NodeSessionHandler.BridgeToken(old), "S1", true), (_calls[0].Route, _calls[1].Route, bridge.GetProperty("token").GetString(),
            bridge.GetProperty("stamp").GetString(), bridge.GetProperty("issued").GetInt64() < bridge.GetProperty("expires").GetInt64()));
        // Another account: the bridged session is ended at once
        Assert.Equal(sameAccount ? [] : [("end", $$"""{"tokens":["{{NodeSessionHandler.BridgeToken(old)}}"]}""")], _calls.Skip(2).Select(c => (c.Route, c.Body.GetRawText())));
        http.Response.Headers.SetCookie = setByThePage;
        await _response.StartAsync();
        Assert.Equal(sent, http.Response.Headers.SetCookie.ToString());
    }

    [Fact]
    public async Task ANewSignIn_EndsWhatTheRequestCarried_AndDeletesItsOldCookies()
    {
        var http = Request($"inv_session={Token}; .AspNetCore.Cookies=chunks-2; .AspNetCore.CookiesC1=a; other=x");
        await http.AuthenticateAsync();
        _answer = _ => HttpStatusCode.OK;
        Assert.True(await http.RequestServices.GetRequiredService<NodeSessions>().StartAsync(7, "sam", false, http));
        // The derived token of the old cookie is Node's (bridge case "chunks-2" of tests/fixtures/signin-rules.json)
        Assert.Equal($$"""{"userId":7,"username":"sam","persistent":false,"secure":false,"replaces":["{{Token}}","HTtJj37_j-vdyMQaotCYJZi0-W-Uh_xOiConzZ4aFhQ"],"oldCookies":[".AspNetCore.Cookies",".AspNetCore.CookiesC1"]}""", _calls[^1].Body.GetRawText());
        Assert.Equal("inv_session=bridged; path=/", http.Response.Headers.SetCookie.ToString());
    }

    // The account key from the text Node sends is the one from the value EF reads, for every shape of the fixture.
    [Fact]
    public async Task TheAccountFromTheStoredText_IsTheOneFromTheValueEfReads()
    {
        await using var db = new StockDatabase();
        await db.InitializeAsync();
        await db.Read(d => d.Database.ExecuteSqlRawAsync("INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (7, 'sam', '', 3, 1, '')"));
        foreach (var text in JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "signin-rules.json"))).RootElement.GetProperty("canonDate").EnumerateArray().Select(c => c.GetProperty("text").GetString()!))
        {
            await db.Read(d => d.Database.ExecuteSqlAsync($"UPDATE Users SET CreatedAt = {text}"));
            string? ef, node;
            try { ef = SignInRules.AccountKey(7, (await db.Read(d => d.Users.AsNoTracking().SingleAsync())).CreatedAt); } catch (FormatException) { ef = null; }
            try { node = NodeSessionHandler.AccountKey(Sam with { CreatedAt = text }); } catch (FormatException) { node = null; }
            Assert.True(ef == node, text);
        }
    }

    // #65 step 10: a restore holds Node's writes back; only a Node that runs and does not confirm it stops the restore
    [Fact]
    public async Task HoldingNodesWrites_NeedsTheAnswerOfARunningNode()
    {
        var node = Request().RequestServices.GetRequiredService<NodeSessions>();
        _answer = _ => HttpStatusCode.OK;
        await node.HoldNodeAsync(true);
        await node.HoldNodeAsync(false);
        Assert.Equal([("pause", """{"on":true}"""), ("pause", """{"on":false}""")], _calls.Select(c => (c.Route, c.Body.GetRawText())));
        _answer = _ => HttpStatusCode.InternalServerError;
        var refused = await Assert.ThrowsAsync<InventoryStore.Infrastructure.Data.DatabaseSetupException>(() => node.HoldNodeAsync(true));
        Assert.Equal("Bookings could not be paused, so nothing was changed. Try again.", NodeMigrate.RestoreText(refused));
        await new NodeSessions(() => null, new HttpMessageInvoker(new FakeNode(this))).HoldNodeAsync(true);
        Assert.Equal(3, _calls.Count);
    }

    // The header a booking in Node needs (server/src/visitor.ts): the login name, not the display name
    [Fact]
    public async Task TheUserHeader_NamesTheAccountOfTheSignIn()
    {
        _answer = _ => HttpStatusCode.OK;
        var user = (await Request($"inv_session={Token}").AuthenticateAsync()).Principal!;
        var json = System.Text.Encoding.UTF8.GetString(System.Buffers.Text.Base64Url.DecodeFromChars(NodeShell.User(user)));
        Assert.Equal($$"""{"id":7,"username":"sam","account":"{{NodeSessionHandler.AccountKey(Sam)}}"}""", json);
    }

    private sealed class FakeNode(NodeSessionHandlerTests test) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            var route = request.RequestUri!.AbsolutePath["/internal/".Length..].Replace("session/", "");
            test._calls.Add((route, JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancel)).RootElement));
            Assert.Equal("k", request.Headers.GetValues("X-Internal-Key").Single());
            if (test._answer(route) == HttpStatusCode.RequestTimeout) await Task.Delay(Timeout.Infinite, cancel);
            return new(test._answer(route)) { Content = new StringContent(route is "end" or "pause" ? "" : JsonSerializer.Serialize(Sam, JsonSerializerOptions.Web)) };
        }
    }

    // Runs the callbacks of Response.OnStarting, last registered first, as the server does.
    private sealed class Starting : HttpResponseFeature
    {
        private readonly List<(Func<object, Task> Callback, object State)> _callbacks = [];
        public override void OnStarting(Func<object, Task> callback, object state) => _callbacks.Insert(0, (callback, state));
        public async Task StartAsync() { foreach (var (callback, state) in _callbacks) await callback(state); }
    }
}
