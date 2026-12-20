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

    /// <summary>Answered by Node, only in Development; the process tests use it.</summary>
    public const string TestPath = "/test/node-echo";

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

    /// <summary>The routes Node answers, by method and route pattern (#65 step 3c; the sign-out since step 5, the Test buttons
    /// of the notifications and the webhook endpoints since step 6, the vendors, costs and forecast since step 7e, the barcode lookup since 7f, the safety data sheets since 7g, the API keys and the Public API's reads and document since 7h), and in
    /// Development the test route. Each has a .NET stand-in (NodeForwarding.MapRoutes), so the app matches, signs in and
    /// checks the roles and the token, and forwards it; it answers 503 while Node cannot.</summary>
    public static IReadOnlyList<NodeRoute> Routes(bool development) => [new("GET", "/i18n/{code}.js"), new("GET", "/language/{code}"),
        new("GET", "/manifest.webmanifest"), new("GET", "/terminal.webmanifest"), new("POST", "/Auth/Logout"),
        new("POST", "/api/ntfy/test", "Admin"), new("POST", "/api/webhooks/{id:int}/test", "Admin"), new("GET", "/api/webhooks", "Admin"),
        new("POST", "/api/webhooks", "Admin"), new("POST", "/api/webhooks/{id:int}/delete", "Admin"), new("GET", "/api/vendors", "*"),
        new("GET", "/api/vendors/search", "*"), new("GET", "/api/vendors/{id:int}", "*"), new("POST", "/api/vendors", "Admin,Manager"),
        new("PUT", "/api/vendors/{id:int}", "Admin,Manager"), new("DELETE", "/api/vendors/{id:int}", "Admin,Manager"),
        new("POST", "/api/vendors/quick-create", "Admin,Manager,Staff"), new("GET", "/api/cost/item/{itemId:int}", "*"),
        new("POST", "/api/cost/item/{itemId:int}", "Admin,Manager"), new("GET", "/api/cost/valuation", "Admin,Manager"),
        new("GET", "/api/forecast", "Admin,Manager"), new("POST", "/api/barcode-lookup", "*"), new("GET", "/api/metadata", "*"),
        new("POST", "/api/metadata/{id:int}/refresh", "Admin,Manager"), new("POST", "/api/metadata/{id:int}/delete", "Admin,Manager"),
        new("GET", "/api/lookup/sources", "Admin"), new("POST", "/api/lookup/sources", "Admin"), new("POST", "/api/lookup/cache/clear", "Admin"),
        new("GET", "/api/sds/item/{itemId:int}", "*"), new("POST", "/api/sds/lookup", "Admin,Manager"), new("GET", "/api/sds", "Admin,Manager"),
        new("POST", "/api/sds/{id:int}/delete", "Admin,Manager"), new("GET", "/api/apikeys", "Admin"), new("POST", "/api/apikeys", "Admin"),
        new("POST", "/api/apikeys/{id:int}/rotate", "Admin"), new("POST", "/api/apikeys/{id:int}/enabled", "Admin"),
        new("POST", "/api/apikeys/{id:int}/delete", "Admin"), new("GET", "/api/v1/consumables"), new("GET", "/api/v1/consumables/{id:int}"),
        new("GET", "/api/v1/consumables/by-sku/{sku}"), new("GET", "/api/docs/v1/openapi.json"),
        .. development ? new[] { new NodeRoute("GET", TestPath) } : []];

    /// <summary>The path Node gets: the pattern's literal parts as written (ASP.NET matched them ignoring case and a
    /// trailing slash), each route value as the handler sees it (decoded, except %2F), encoded once. Node decodes once.</summary>
    public static string CanonicalPath(string pattern, IReadOnlyDictionary<string, object?> values) =>
        Parameter().Replace(pattern, m => Uri.EscapeDataString(values.GetValueOrDefault(m.Groups[1].Value)?.ToString() ?? ""));

    [System.Text.RegularExpressions.GeneratedRegex(@"\{([A-Za-z_][A-Za-z0-9_]*)(?::int)?\}")]
    internal static partial System.Text.RegularExpressions.Regex Parameter();

    public static bool IsForwarded(IReadOnlyList<NodeRoute> routes, string method, string? pattern) =>
        pattern is not null && routes.Any(r => r.Method.Equals(method, StringComparison.OrdinalIgnoreCase) && r.Pattern == pattern);
}

/// <summary>
/// Where the ready Node server answers, and the key of its start. ToString leaves the key out, so a log line or an error
/// text that prints a target cannot reveal it.
/// </summary>
public sealed record NodeTarget(string Prefix, string Key, int ProcessId)
{
    public override string ToString() => $"NodeTarget {{ Prefix = {Prefix}, Key = <key>, ProcessId = {ProcessId} }}";
}

/// <summary>A route Node answers. Node's own /internal/ routes are only for the app and are never forwarded. Roles: the
/// roles the app requires before it forwards (as [Authorize(Roles = ...)]), "*" for any signed-in visitor, null for none.</summary>
public sealed record NodeRoute
{
    public string Method { get; }
    public string Pattern { get; }
    public string? Roles { get; }

    public NodeRoute(string method, string pattern, string? roles = null)
    {
        if (!pattern.StartsWith('/') || pattern.StartsWith("/internal", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException($"Node cannot answer {pattern} for clients", nameof(pattern));
        if (pattern.Count(c => c is '{' or '}') != 2 * NodeHostRules.Parameter().Count(pattern)) // CanonicalPath rebuilds no other
            throw new ArgumentException($"Node cannot answer {pattern}: only plain {{name}} and {{name:int}} parameters", nameof(pattern));
        (Method, Pattern, Roles) = (method, pattern, roles);
    }
}
