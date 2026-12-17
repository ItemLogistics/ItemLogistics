using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

// The rules the app applies to the Node server beside it (#65 step 3); the process itself is tested in tests/node-host.
public class NodeHostRulesTests
{
    [Fact]
    public void TheModeIsOnUnlessSetToOff()
    {
        foreach (var off in new[] { "off", " OFF ", "Off" })
            Assert.False(NodeHostRules.IsOn(off), off);
        foreach (var on in new[] { null, "", " ", "on", " ON ", "0", "false", "no", "of" })
            Assert.True(NodeHostRules.IsOn(on), on);
        foreach (var known in new[] { null, "", " ", "on", "OFF", " off " })
            Assert.True(NodeHostRules.IsKnownMode(known), known);
        foreach (var unknown in new[] { "0", "false", "no", "of", "onn" })
            Assert.False(NodeHostRules.IsKnownMode(unknown), unknown);
    }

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
        var seconds = Enumerable.Range(0, 10).Select(n => NodeHostRules.RestartDelay(n).TotalSeconds);
        Assert.Equal([1, 1, 2, 4, 8, 16, 32, 60, 60, 60], seconds);
        Assert.Equal(TimeSpan.FromSeconds(60), NodeHostRules.RestartDelay(int.MaxValue));
        Assert.Equal(TimeSpan.FromMinutes(5), NodeHostRules.StableUptime);
    }

    [Fact]
    public void ClientsCannotSendInternalOrProxyHeadersToNode()
    {
        foreach (var name in new[] { "X-Internal-Key", "x-internal-culture", "X-INTERNAL-Anything", "X-Forwarded-For",
                     "x-forwarded-proto", "X-Original-For", "Forwarded" })
            Assert.True(NodeHostRules.IsKeptFromNode(name), name);
        foreach (var name in new[] { "Cookie", "Accept-Language", "X-Api-Key", "X-Local-Secret", "X-Internals", "Forwarded-For" })
            Assert.False(NodeHostRules.IsKeptFromNode(name), name);
    }

    [Fact]
    public void OnlyInternalHeadersAreKeptFromNodesAnswers()
    {
        Assert.True(NodeHostRules.IsInternal("X-Internal-Echo"));
        Assert.True(NodeHostRules.IsInternal("x-internal-key"));
        Assert.False(NodeHostRules.IsInternal("X-Forwarded-For"));
        Assert.False(NodeHostRules.IsInternal("Cache-Control"));
    }

    [Fact]
    public void TheTranslationsTheLanguageSwitchAndTheManifestsAreForwarded()
    {
        string[] moved = ["GET /i18n/{code}.js", "GET /language/{code}", "GET /manifest.webmanifest", "GET /terminal.webmanifest"];
        Assert.Equal(moved, NodeHostRules.Routes(false).Select(r => $"{r.Method} {r.Pattern}"));
        Assert.Equal([.. moved, "GET " + NodeHostRules.TestPath], NodeHostRules.Routes(true).Select(r => $"{r.Method} {r.Pattern}"));
    }

    [Fact]
    public void NodeGetsThePatternsLiteralsAndEachValueEncodedOnce()
    {
        string Path(string pattern, object? value) => NodeHostRules.CanonicalPath(pattern, new Dictionary<string, object?> { ["code"] = value });
        Assert.Equal("/i18n/de.js", Path("/i18n/{code}.js", "de"));
        Assert.Equal("/i18n/DE.js", Path("/i18n/{code}.js", "DE"));
        Assert.Equal("/language/a%252Fb", Path("/language/{code}", "a%2Fb")); // ASP.NET leaves %2F encoded in a value
        Assert.Equal("/language/a%2Fb", Path("/language/{code}", "a/b"));
        Assert.Equal("/language/%C3%A4%20%2B%3F%23", Path("/language/{code}", "\u00e4 +?#"));
        Assert.Equal("/language/", Path("/language/{code}", null));
    }

    [Fact]
    public void ARouteIsForwardedByItsMethodAndItsExactPattern()
    {
        var routes = NodeHostRules.Routes(development: true);
        Assert.True(NodeHostRules.IsForwarded(routes, "GET", NodeHostRules.TestPath));
        Assert.True(NodeHostRules.IsForwarded(routes, "get", NodeHostRules.TestPath));
        Assert.False(NodeHostRules.IsForwarded(routes, "POST", NodeHostRules.TestPath));
        Assert.False(NodeHostRules.IsForwarded(routes, "HEAD", NodeHostRules.TestPath));
        Assert.False(NodeHostRules.IsForwarded(routes, "GET", NodeHostRules.TestPath + "/x"));
        Assert.False(NodeHostRules.IsForwarded(routes, "GET", null));
    }

    [Fact]
    public void ATargetNeverPrintsItsKey()
    {
        const string key = "0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF";
        var target = new NodeTarget("http://127.0.0.1:41234/", key, 4321);
        var text = target.ToString();
        Assert.DoesNotContain(key, text);
        Assert.Equal("NodeTarget { Prefix = http://127.0.0.1:41234/, Key = <key>, ProcessId = 4321 }", text);
        Assert.DoesNotContain(key, $"{target}");
        Assert.DoesNotContain(key, string.Join(", ", new[] { target }));
        Assert.Equal(key, target.Key);
    }

    [Fact]
    public void NodesInternalRoutesCanNeverBeForwarded()
    {
        foreach (var pattern in new[] { "/internal/health", "/Internal/x", "/internal", "relative" })
            Assert.Throws<ArgumentException>(() => new NodeRoute("GET", pattern));
        foreach (var pattern in new[] { "/a/{code?}", "/a/{*rest}", "/a/{id:int}", "/a/{x=1}", "/a/{{x}}" })
            Assert.Throws<ArgumentException>(() => new NodeRoute("GET", pattern));
    }
}
