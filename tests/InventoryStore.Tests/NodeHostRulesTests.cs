using System.Text.Json;
using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

// The rules the app applies to the Node server beside it (#65 step 3); the process itself is tested in tests/node-host.
public class NodeHostRulesTests
{
    [Fact]
    public void EveryNodeVariableIsRemovedAndNothingElse()
    {
        var environment = new Dictionary<string, string?>
        {
            ["NODE_OPTIONS"] = "--require evil.js", ["NODE_PATH"] = "/x", ["node_debug"] = "http",
            ["NODE_TLS_REJECT_UNAUTHORIZED"] = "0", ["PATH"] = "/usr/bin", ["ITEMLOGISTICS_NODE_PORT"] = "7160",
            ["MY_NODE_X"] = "kept",
        };
        NodeHostRules.CleanEnvironment(environment);
        Assert.Equal(["ITEMLOGISTICS_NODE_PORT", "MY_NODE_X", "PATH"], environment.Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public void RestartsWaitLongerAfterEachCrashUpToAMinute()
    {
        Assert.Equal([1, 1, 2, 4, 8, 16, 32, 60, 60, 60], Enumerable.Range(0, 10).Select(n => NodeHostRules.RestartDelay(n).TotalSeconds));
        Assert.Equal(TimeSpan.FromSeconds(60), NodeHostRules.RestartDelay(int.MaxValue));
        Assert.Equal(TimeSpan.FromMinutes(5), NodeHostRules.StableUptime);
    }

    [Fact]
    public void ClientsCannotSendInternalOrProxyHeadersToNode()
    {
        foreach (var name in new[] { "X-Internal-Key", "x-internal-culture", "X-Internal-User", "X-INTERNAL-Anything", "X-Forwarded-For",
                     "x-forwarded-proto", "X-Original-For", "Forwarded" })
            Assert.True(NodeHostRules.IsKeptFromNode(name), name);
        foreach (var name in new[] { "Cookie", "Accept-Language", "X-Api-Key", "X-Local-Secret", "X-Internals", "Forwarded-For" })
            Assert.False(NodeHostRules.IsKeptFromNode(name), name);
        // Only the internal ones are kept from Node's answers
        Assert.Equal([true, true, false, false], new[] { "X-Internal-Echo", "x-internal-key", "X-Forwarded-For", "Cache-Control" }.Select(NodeHostRules.IsInternal));
    }

    // The rows of tests/contract/routes.json (dumped from the app) whose handler is the stand-in, with sign-in and roles
    [Fact]
    public void TheForwardedRoutesAreTheNodeRowsOfTheRouteList()
    {
        var rows = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "routes.json"))).RootElement.EnumerateArray()
            .Where(r => r.GetProperty("handler").GetString() == "Node.NodeForwarding.MapRoutes").Select(r => $"{r.GetProperty("method")} "
                + $"{r.GetProperty("path")} {r.GetProperty("auth")} {string.Join(',', r.GetProperty("roles").EnumerateArray())}");
        var moved = NodeHostRules.Routes(false).Select(r => $"{r.Method} {r.Pattern} {(r.Roles is null ? "none" : "cookie")} "
            + string.Join(',', (r.Roles is null or "*" ? "" : r.Roles).Split(',', StringSplitOptions.RemoveEmptyEntries).Order(StringComparer.Ordinal)));
        Assert.Equal(rows.Order(StringComparer.Ordinal), moved.Order(StringComparer.Ordinal));
        Assert.Equal([.. NodeHostRules.Routes(false), new NodeRoute("GET", NodeHostRules.TestPath)], NodeHostRules.Routes(true));
    }

    [Fact]
    public void NodeGetsThePatternsLiteralsAndEachValueEncodedOnce()
    {
        const string I = "/i18n/{code}.js", L = "/language/{code}", G = NodeHostRules.GuidePattern; // The a%2Fb rows (last): ASP.NET leaves %2F encoded
        foreach (var (pattern, value, path) in new (string, string?, string)[] { (I, "de", "/i18n/de.js"), (I, "DE", "/i18n/DE.js"), (L, "a/b", "/language/a%2Fb"), (L, null, "/language/"),
            (L, "\u00e4 +?#", "/language/%C3%A4%20%2B%3F%23"), (G, "fonts/Inter-latin.woff2", "/guide/fonts/Inter-latin.woff2"), (G, null, "/guide/"), (G, "..\\x", "/guide/..%5Cx"),
            (G, "../x/./y", "/guide/%252E%252E/x/%252E/y"), (G, "favicon.svg/", "/guide/favicon.svg/"), (L, "a%2Fb", "/language/a%252Fb"), (G, "a%2Fb", "/guide/a%252Fb") })
            Assert.Equal((path, path), (NodeHostRules.CanonicalPath(pattern, new Dictionary<string, object?> { [pattern == G ? "path" : "code"] = value }),
                pattern == G ? new Uri("http://127.0.0.1:1" + path).AbsolutePath : path)); // System.Uri removes no segment of the guide's on the way to Node
    }

    [Fact]
    public void ARouteIsForwardedByItsMethodAndItsExactPattern()
    {
        var routes = NodeHostRules.Routes(development: true);
        Assert.NotNull(NodeHostRules.Forwarded(routes, "GET", NodeHostRules.TestPath));
        Assert.NotNull(NodeHostRules.Forwarded(routes, "get", NodeHostRules.TestPath));
        Assert.Null(NodeHostRules.Forwarded(routes, "POST", NodeHostRules.TestPath));
        Assert.Null(NodeHostRules.Forwarded(routes, "HEAD", NodeHostRules.TestPath));
        Assert.Null(NodeHostRules.Forwarded(routes, "GET", NodeHostRules.TestPath + "/x"));
        Assert.Null(NodeHostRules.Forwarded(routes, "GET", null));
    }

    [Fact]
    public void APageAlsoAnswersHeadAndEachAliasIsARouteToItsMainPattern()
    {
        string Rows(string row) => string.Join(" | ", NodeHostRules.Expand(JsonDocument.Parse(row).RootElement).Select(r => $"{r.Method} {r.Pattern}>{r.Target} {r.Shell} {r.Roles}"));
        const string page = """{"method":"GET","pattern":"/G","roles":"*","page":true,"aliases":["/H"]}""";
        Assert.Equal("GET /G>/G True * | HEAD /G>/G True * | GET /H>/G True * | HEAD /H>/G True *", Rows(page));
        Assert.Equal("POST /a>/a True  | POST /b>/a True ", Rows("""{"method":"POST","pattern":"/a","roles":null,"page":true,"aliases":["/b"]}"""));
        Assert.Equal("GET /c>/c False Admin", Rows("""{"method":"GET","pattern":"/c","roles":"Admin"}"""));
        Assert.Equal(new NodeRoute("HEAD", "/H", "*") { Shell = true, Target = "/G" }, NodeHostRules.Forwarded([.. NodeHostRules.Expand(JsonDocument.Parse(page).RootElement)], "head", "/H"));
    }

    [Fact]
    public void ATargetNeverPrintsItsKey()
    {
        const string key = "0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF";
        var target = new NodeTarget("http://127.0.0.1:41234/", key, 4321);
        Assert.Equal("NodeTarget { Prefix = http://127.0.0.1:41234/, Key = <key>, ProcessId = 4321 }", target.ToString());
        Assert.DoesNotContain(key, $"{target} {string.Join(", ", new[] { target })}");
        Assert.Equal(key, target.Key);
    }

    [Fact]
    public void NodesInternalRoutesCanNeverBeForwarded()
    {
        foreach (var pattern in new[] { "/internal/health", "/Internal/x", "/internal", "relative" })
            Assert.Throws<ArgumentException>(() => new NodeRoute("GET", pattern));
        foreach (var pattern in new[] { "/a/{code?}", "/a/{*rest}", "/a/{id:long}", "/a/{id:int?}", "/a/{x=1}", "/a/{{x}}", "/a/{**rest}", "/guide/{**rest}", "/guide/x/{**path}", "/{**path}", "/Guide/{**path}" })
            Assert.Throws<ArgumentException>(() => new NodeRoute("GET", pattern));
        Assert.Equal("/a/5/test", NodeHostRules.CanonicalPath(new NodeRoute("POST", "/a/{id:int}/test", "Admin").Pattern, new Dictionary<string, object?> { ["id"] = 5 }));
    }
}
