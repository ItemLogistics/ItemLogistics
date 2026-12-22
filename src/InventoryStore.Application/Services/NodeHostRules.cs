namespace InventoryStore.Application.Services;

/// <summary>
/// The rules for running the Node server beside the app (#65 step 3): its settings, the environment it starts with,
/// how fast it is restarted, which requests go to it and which headers never pass. The app's NodeServer and
/// NodeForwarding apply them; they live here so they can be tested without starting anything.
/// </summary>
public static partial class NodeHostRules
{
    // Read from the environment or appsettings.json. The mode switched Node off until #65 step 3g; it is no longer
    // read, and NodeServer logs a value that is still set.
    public const string ModeSetting = "ITEMLOGISTICS_NODE_MODE";
    public const string ExeSetting = "ITEMLOGISTICS_NODE_EXE";
    public const string ServerSetting = "ITEMLOGISTICS_NODE_SERVER";

    public const string KeyHeader = "X-Internal-Key";
    public const string CultureHeader = "X-Internal-Culture";
    /// <summary>Only for a signed-in visitor: the roles of the sign-in, separated by commas (empty when it has none).</summary>
    public const string RolesHeader = "X-Internal-Roles";
    /// <summary>Only for a signed-in visitor: base64url of the JSON {id, username, account} (server/src/visitor.ts).</summary>
    public const string UserHeader = "X-Internal-User";

    /// <summary>Answered by Node, only in Development; the process tests use it.</summary>
    public const string TestPath = "/test/node-echo";
    /// <summary>Only in Development: more entries for the table, as its JSON, for a process test's own routes.</summary>
    public const string TestRoutesSetting = "ITEMLOGISTICS_TEST_ROUTES";

    /// <summary>The user guide's files (#65 step 8f): the one catch-all Node answers, looked up there in a fixed list.</summary>
    public const string GuidePattern = "/guide/{**path}";

    /// <summary>After this long without a crash, the next restart waits the shortest time again.</summary>
    public static readonly TimeSpan StableUptime = TimeSpan.FromMinutes(5);

    /// <summary>1, 2, 4 … seconds after the 1st, 2nd, 3rd … crash in a row, at most 60.</summary>
    public static TimeSpan RestartDelay(int crashesInARow) =>
        TimeSpan.FromSeconds(Math.Min(60, 1 << Math.Clamp(crashesInARow - 1, 0, 6)));

    /// <summary>
    /// Removes every NODE_* variable (NODE_OPTIONS, NODE_PATH, NODE_TLS_REJECT_UNAUTHORIZED …) from the environment
    /// Node starts with: a value set for the whole machine must not load code into it or weaken it.
    /// </summary>
    public static void CleanEnvironment(IDictionary<string, string?> environment)
    {
        foreach (var name in environment.Keys.Where(k => k.StartsWith("NODE_", StringComparison.OrdinalIgnoreCase)).ToList())
            environment.Remove(name);
    }

    /// <summary>
    /// A request header the client may not pass to Node: the internal ones are set by the app alone, and the proxy
    /// headers would let a client tell Node a false address or scheme.
    /// </summary>
    public static bool IsKeptFromNode(string header) =>
        IsInternal(header)
        || header.StartsWith("X-Forwarded-", StringComparison.OrdinalIgnoreCase)
        || header.StartsWith("X-Original-", StringComparison.OrdinalIgnoreCase)
        || header.Equals("Forwarded", StringComparison.OrdinalIgnoreCase);

    /// <summary>An internal header: never taken from a client, never passed on from Node's answers.</summary>
    public static bool IsInternal(string header) => header.StartsWith("X-Internal-", StringComparison.OrdinalIgnoreCase);

    /// <summary>The routes Node answers, by method and route pattern, and in Development the test route. The table is
    /// written in Node (server/src/routes/forwarded.ts, #65 step 8c) and embedded as server/forwarded-routes.json. Each has
    /// a .NET stand-in (NodeForwarding.MapRoutes), so the app matches, signs in and checks the roles and the token, and
    /// forwards it; it answers 503 while Node cannot. One entry is one route per method and pattern (step 8d): a page
    /// gets the shell context, a GET page also answers HEAD, and each alias is a route of its own for the main pattern.</summary>
    public static IReadOnlyList<NodeRoute> Routes(bool development) => [.. Table.Value, .. development ? new[] { new NodeRoute("GET", TestPath) } : [],
        .. development && Environment.GetEnvironmentVariable(TestRoutesSetting) is { Length: > 0 } rows ? Read(System.Text.Json.JsonDocument.Parse(rows)) : []];

    private static readonly Lazy<NodeRoute[]> Table = new(() =>
        Read(System.Text.Json.JsonDocument.Parse(typeof(NodeHostRules).Assembly.GetManifestResourceStream("forwarded-routes.json")!)));

    private static NodeRoute[] Read(System.Text.Json.JsonDocument table)
    {
        using (table) return [.. table.RootElement.EnumerateArray().SelectMany(Expand)];
    }

    /// <summary>The routes of one entry of the table (NodeHostRulesTests).</summary>
    public static IEnumerable<NodeRoute> Expand(System.Text.Json.JsonElement r)
    {
        var (method, pattern, page) = (r.GetProperty("method").GetString()!, r.GetProperty("pattern").GetString()!, r.TryGetProperty("page", out var p) && p.GetBoolean());
        string[] aliases = r.TryGetProperty("aliases", out var a) ? [.. a.EnumerateArray().Select(x => x.GetString()!)] : [];
        var upload = r.TryGetProperty("upload", out var u) ? new NodeUpload(u.GetProperty("handler").GetString()!, u.GetProperty("roles").GetString()!, u.GetProperty("maxBody").GetInt64()) : null;
        return from each in (string[])[pattern, .. aliases] from m in page && method == "GET" ? ["GET", "HEAD"] : new[] { method }
               select new NodeRoute(m, each, r.GetProperty("roles").GetString()) { Shell = page, Target = pattern, Upload = upload };
    }

    /// <summary>The path Node gets: the pattern's literal parts as written (ASP.NET matched them ignoring case and a
    /// trailing slash), each route value as the handler sees it (decoded, except %2F), encoded once. Node decodes once.
    /// The guide's value is encoded per part between its slashes; a part of dots only has each dot escaped twice, as
    /// System.Uri, which the request goes through, removes a dot segment even when it is escaped once.</summary>
    public static string CanonicalPath(string pattern, IReadOnlyDictionary<string, object?> values) => pattern == GuidePattern
        ? "/guide/" + string.Join('/', (values.GetValueOrDefault("path")?.ToString() ?? "").Split('/')
            .Select(part => part != "" && part.Trim('.') == "" ? part.Replace(".", "%252E") : Uri.EscapeDataString(part)))
        : Parameter().Replace(pattern, m => Uri.EscapeDataString(values.GetValueOrDefault(m.Groups[1].Value)?.ToString() ?? ""));

    [System.Text.RegularExpressions.GeneratedRegex(@"\{([A-Za-z_][A-Za-z0-9_]*)(?::int)?\}")]
    internal static partial System.Text.RegularExpressions.Regex Parameter();

    public static NodeRoute? Forwarded(IReadOnlyList<NodeRoute> routes, string method, string? pattern) =>
        pattern is null ? null : routes.FirstOrDefault(r => r.Method.Equals(method, StringComparison.OrdinalIgnoreCase) && r.Pattern == pattern);
}

/// <summary>
/// Where the ready Node server answers, and the key of its start. ToString leaves the key out, so a log line or an error
/// text that prints a target cannot reveal it.
/// </summary>
public sealed record NodeTarget(string Prefix, string Key, int ProcessId)
{
    public override string ToString() => $"NodeTarget {{ Prefix = {Prefix}, Key = <key>, ProcessId = {ProcessId} }}";
}

/// <summary>The upload of a route: a request with this ?handler=, from a visitor with one of these roles, may send a body of up
/// to MaxBody bytes, and Node may take long to answer it (NodeForwarding). Every other request keeps the usual limits.</summary>
public sealed record NodeUpload(string Handler, string Roles, long MaxBody);

/// <summary>A route Node answers. Node's own /internal/ routes are only for the app and are never forwarded. Roles: the
/// roles the app requires before it forwards (as [Authorize(Roles = ...)]), "*" for any signed-in visitor, null for none.
/// Shell: a page, which gets the shell context (NodeShell); Target: the pattern whose path Node gets (an alias's main one).</summary>
public sealed record NodeRoute
{
    public string Method { get; }
    public string Pattern { get; }
    public string? Roles { get; }
    public bool Shell { get; init; }
    public string Target { get; init; }
    public NodeUpload? Upload { get; init; }

    public NodeRoute(string method, string pattern, string? roles = null)
    {
        if (!pattern.StartsWith('/') || pattern.StartsWith("/internal", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException($"Node cannot answer {pattern} for clients", nameof(pattern));
        if (pattern != NodeHostRules.GuidePattern // CanonicalPath rebuilds no other parameter, and no other catch-all
            && pattern.Count(c => c is '{' or '}') != 2 * NodeHostRules.Parameter().Count(pattern))
            throw new ArgumentException($"Node cannot answer {pattern}: only plain {{name}} and {{name:int}} parameters", nameof(pattern));
        (Method, Pattern, Roles, Target) = (method, pattern, roles, pattern);
    }
}
