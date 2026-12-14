using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

/// <summary>
/// Looks for addresses of other servers in pages, scripts and services. Somebody who adds one has to add it here
/// and, if the app or the browser connects to it, to the card "Connections to the internet" under Settings > General.
/// </summary>
public partial class InternetConnectionTests
{
    // Shown in the card.
    private static readonly string[] Connections =
    [
        "openlibrary.org", "api.upcitemdb.com", "world.openfoodfacts.org", // Online Product Lookup
        "pubchem.ncbi.nlm.nih.gov",     // Safety Data Sheets
        "integrate.api.nvidia.com",     // AI Assistant
        "api.mailjet.com",              // Email Delivery
        "ntfy.sh",                      // Notifications
        "us.i.posthog.com",             // Usage message
        "maps.google.com",              // Map links
        "api.github.com",               // Update check
        "github.com", "localtunnel.me", "serveo.net" // Tunnels
    ];

    // Names, examples and links to read more. Nothing is loaded from there.
    private static readonly string[] OnlyMentioned =
    [
        "learn.microsoft.com", "letsencrypt.org", "console.serveo.net", "yourname.serveousercontent.com",
        "build.nvidia.com", "www.mailjet.com", "inventory.example.com", "example.com"
    ];

    [Fact]
    public void EveryOtherServerIsKnown()
    {
        var unknown = Files("*.cs", "*.cshtml", "*.js", "*.css", "*.html")
            .SelectMany(file => Address().Matches(File.ReadAllText(file)).Select(m => (File: Path.GetFileName(file), Host: m.Groups[1].Value.ToLowerInvariant())))
            .Where(a => a.Host.Contains('.') && !Connections.Contains(a.Host) && !OnlyMentioned.Contains(a.Host) && !IsLocal(a.Host))
            .Distinct();

        Assert.Empty(unknown);
    }

    [Fact]
    public void PagesLoadNothingFromOtherServers()
    {
        var loading = Files("*.cshtml", "*.js", "*.css", "*.html")
            .SelectMany(file => Loading().Matches(File.ReadAllText(file)).Select(m => $"{Path.GetFileName(file)}: {m.Value}"));

        Assert.Empty(loading);
    }

    // It is written for the website, and the app shows it, too. Only its pictures are left out there.
    [Fact]
    public void TheUserGuideLoadsNothingFromOtherServers()
    {
        var docs = Path.Combine(Source(), "..", "docs");
        var loading = new[] { "user-guide.html", "theme.css", "site.css" }
            .SelectMany(file => Loading().Matches(Regex.Replace(File.ReadAllText(Path.Combine(docs, file)), @"<img\b[^>]*>", "")))
            .Select(m => m.Value);

        Assert.Empty(loading);
    }

    [Theory]
    [InlineData("""<script src="https://cdn.example.net/a.js">""")]
    [InlineData("""<link rel="stylesheet" href="//cdn.example.net/a.css">""")]
    [InlineData("""<iframe class="a" src='https://example.net/'>""")]
    [InlineData("""@import "https://example.net/a.css";""")]
    [InlineData("""background: url(https://example.net/a.png)""")]
    [InlineData("""fetch('https://example.net/a')""")]
    [InlineData("""new WebSocket('wss://example.net/a')""")]
    public void LoadingIsFound(string source) => Assert.Matches(Loading(), source);

    [Theory]
    [InlineData(null, true)]
    [InlineData("true", true)]
    [InlineData("false", false)]
    public async Task ASwitchIsOnUntilItIsTurnedOff(string? stored, bool on)
    {
        var settings = new Settings();
        if (stored is not null) await settings.SetAsync(InternetSwitches.Tunnels, stored);

        Assert.Equal(on, await new InternetSwitches(settings).IsOnAsync(InternetSwitches.Tunnels));
    }

    [Fact]
    public async Task ASwitchCanBeTurnedOffAndOnAgain()
    {
        var switches = new InternetSwitches(new Settings());

        await switches.SetAsync(InternetSwitches.Maps, false);
        Assert.False(await switches.IsOnAsync(InternetSwitches.Maps));
        Assert.True(await switches.IsOnAsync(InternetSwitches.Updates));

        await switches.SetAsync(InternetSwitches.Maps, true);
        Assert.True(await switches.IsOnAsync(InternetSwitches.Maps));
    }

    private sealed class Settings : ISettingsService
    {
        private readonly Dictionary<string, string?> _values = [];
        public Task<string?> GetAsync(string key) => Task.FromResult(_values.GetValueOrDefault(key));
        public Task SetAsync(string key, string? value) { _values[key] = value; return Task.CompletedTask; }
        public Task<Dictionary<string, string?>> GetAllAsync() => Task.FromResult(_values);
    }

    private static bool IsLocal(string host) => Regex.IsMatch(host, @"^[\d.]+$");

    private static IEnumerable<string> Files(params string[] patterns) =>
        patterns.SelectMany(p => Directory.EnumerateFiles(Source(), p, SearchOption.AllDirectories))
            .Where(f => !Regex.IsMatch(f.Replace('\\', '/'), "/(bin|obj|lib)/"));

    private static string Source([CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", "..", "src"));

    [GeneratedRegex(@"\b(?:https?|wss?)://([a-zA-Z0-9.-]+[a-zA-Z0-9])")]
    private static partial Regex Address();

    [GeneratedRegex(@"<(?:script|img|iframe|source|video|audio|embed)\b[^>]*\bsrc=[""'](?:https?:)?//[^""']*"
        + @"|<link\b(?![^>]*\brel=""canonical"")[^>]*\bhref=[""'](?:https?:)?//[^""']*"
        + @"|@import\s+(?:url\()?[""']?(?:https?:)?//[^""')]*"
        + @"|\burl\([""']?(?:https?:)?//[^""')]*"
        + @"|\b(?:fetch|import|importScripts|Worker|EventSource|WebSocket|sendBeacon)\(\s*[""'`](?:https?:|wss?:)?//[^""'`]*"
        + @"|\.src\s*=\s*[""'`](?:https?:)?//[^""'`]*", RegexOptions.IgnoreCase)]
    private static partial Regex Loading();
}
