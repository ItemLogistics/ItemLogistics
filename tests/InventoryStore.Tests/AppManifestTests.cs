using System.Globalization;
using System.Text.Json;
using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

public class AppManifestTests
{
    private static JsonElement In(string culture, Func<AppManifest.Manifest> build)
    {
        var (before, beforeUi) = (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture);
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo(culture);
            return JsonDocument.Parse(AppManifest.Serialize(build())).RootElement;
        }
        finally { (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture) = (before, beforeUi); }
    }

    private static string[] Names(JsonElement manifest) =>
        manifest.GetProperty("shortcuts").EnumerateArray().Select(s => s.GetProperty("name").GetString()!).ToArray();

    private static string[] Urls(JsonElement manifest) =>
        manifest.GetProperty("shortcuts").EnumerateArray().Select(s => s.GetProperty("url").GetString()!).ToArray();

    [Theory]
    [InlineData("en", "Inventory", "Track inventory, check items in and out, and manage your stock.")]
    [InlineData("de", "Inventar", "Inventar führen, Artikel ausleihen und zurückgeben, Bestände verwalten.")]
    [InlineData("de-AT", "Inventar", "Inventar führen, Artikel ausleihen und zurückgeben, Bestände verwalten.")]
    [InlineData("fr", "Inventory", "Track inventory, check items in and out, and manage your stock.")]
    public void TheAppSpeaksTheLanguageOfTheRequest(string culture, string shortName, string description)
    {
        var manifest = In(culture, () => AppManifest.Main(terminalAllowed: true));

        Assert.Equal("Inventory Store", manifest.GetProperty("name").GetString());
        Assert.Equal(shortName, manifest.GetProperty("short_name").GetString());
        Assert.Equal(description, manifest.GetProperty("description").GetString());
        Assert.Equal(culture.StartsWith("de") ? "de" : "en", manifest.GetProperty("lang").GetString());
    }

    [Fact]
    public void TheShortcutsAreScanTerminalAndInventory_InTheLanguage()
    {
        Assert.Equal(["Scan", "Terminal", "Inventory"], Names(In("en", () => AppManifest.Main(true))));
        Assert.Equal(["Scannen", "Terminal", "Inventar"], Names(In("de", () => AppManifest.Main(true))));
        Assert.Equal(["/?scan=1", "/Terminal", "/Inventory"], Urls(In("de", () => AppManifest.Main(true))));
    }

    [Fact]
    public void WhoMayNotUseTheTerminal_GetsNoShortcutToIt()
    {
        var manifest = In("en", () => AppManifest.Main(terminalAllowed: false));

        Assert.Equal(["Scan", "Inventory"], Names(manifest));
        Assert.Equal(["/?scan=1", "/Inventory"], Urls(manifest));
    }

    [Fact]
    public void EveryShortcutHasAnIconAndStaysInTheApp()
    {
        foreach (var shortcut in In("en", () => AppManifest.Main(true)).GetProperty("shortcuts").EnumerateArray())
        {
            Assert.StartsWith("/", shortcut.GetProperty("url").GetString());
            Assert.NotEmpty(shortcut.GetProperty("icons").EnumerateArray());
            Assert.False(string.IsNullOrWhiteSpace(shortcut.GetProperty("short_name").GetString()));
        }
    }

    // An installed app is known by its id. Another id, start address or scope would make a second app, and the
    // installed one would no longer be updated.
    [Theory]
    [InlineData("en", true)]
    [InlineData("de", true)]
    [InlineData("de", false)]
    public void IdStartAndScopeOfTheApp_NeverChange(string culture, bool terminal)
    {
        var manifest = In(culture, () => AppManifest.Main(terminal));

        Assert.Equal("/", manifest.GetProperty("id").GetString());
        Assert.Equal("/", manifest.GetProperty("start_url").GetString());
        Assert.Equal("/", manifest.GetProperty("scope").GetString());
        Assert.Equal("standalone", manifest.GetProperty("display").GetString());
        Assert.Equal(Icons, IconsOf(manifest));
    }

    [Theory]
    [InlineData("en", "Inventory Terminal")]
    [InlineData("de", "Inventar-Terminal")]
    public void TheTerminalStaysAnAppOfItsOwn_InTheLanguage(string culture, string name)
    {
        var manifest = In(culture, AppManifest.Terminal);

        Assert.Equal(name, manifest.GetProperty("name").GetString());
        Assert.Equal("Terminal", manifest.GetProperty("short_name").GetString());
        Assert.Equal("/Terminal", manifest.GetProperty("id").GetString());
        Assert.Equal("/Terminal", manifest.GetProperty("start_url").GetString());
        Assert.Equal("/", manifest.GetProperty("scope").GetString());
        Assert.False(manifest.TryGetProperty("shortcuts", out _));
        Assert.Equal(Icons, IconsOf(manifest));
    }

    private static readonly string[] Icons =
    [
        "/img/icon-192.png 192x192 any", "/img/icon-512.png 512x512 any",
        "/img/icon-maskable-192.png 192x192 maskable", "/img/icon-maskable-512.png 512x512 maskable"
    ];

    private static string[] IconsOf(JsonElement manifest) => manifest.GetProperty("icons").EnumerateArray()
        .Select(i => $"{i.GetProperty("src").GetString()} {i.GetProperty("sizes").GetString()} {i.GetProperty("purpose").GetString()}")
        .ToArray();
}
