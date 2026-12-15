using System.Text.Json;
using System.Text.Json.Serialization;

namespace InventoryStore.Application.Services;

/// <summary>
/// The web app manifests: what a phone, a tablet or a computer shows for the installed app. Name, description and
/// shortcuts follow the language of the request. Id, start address, scope and icons never change, because an
/// installed app is known by its id: a new id would be a second app next to the first.
/// </summary>
public static class AppManifest
{
    public const string ContentType = "application/manifest+json";

    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly IReadOnlyList<Icon> Icons =
    [
        new("/img/icon-192.png", "192x192", "image/png", "any"),
        new("/img/icon-512.png", "512x512", "image/png", "any"),
        new("/img/icon-maskable-192.png", "192x192", "image/png", "maskable"),
        new("/img/icon-maskable-512.png", "512x512", "image/png", "maskable")
    ];

    private static readonly IReadOnlyList<Icon> ShortcutIcons = [new("/img/icon-192.png", "192x192", "image/png", "any")];

    /// <summary>The app. Its shortcuts (long press on the icon) leave out the Terminal for who may not use it.</summary>
    public static Manifest Main(bool terminalAllowed)
    {
        List<Shortcut> shortcuts = [new(T("Scan"), T("Scan a barcode"), "/?scan=1", ShortcutIcons)];
        if (terminalAllowed) shortcuts.Add(new(T("Terminal"), T("Check items out and in by touch"), "/Terminal", ShortcutIcons));
        shortcuts.Add(new(T("Inventory"), T("All items"), "/Inventory", ShortcutIcons));
        return new("Inventory Store", T("Inventory"), T("Track inventory, check items in and out, and manage your stock."),
            Localization.Texts.Current.Code, "/", "/", "/", "#ffffff", Icons, shortcuts);
    }

    /// <summary>The Terminal, a second app of its own for a tablet at the counter.</summary>
    public static Manifest Terminal() =>
        new(T("Inventory Terminal"), T("Terminal"), T("Touch checkout terminal for scanning and checking items in and out."),
            Localization.Texts.Current.Code, "/Terminal", "/Terminal", "/", "#f8f9fa", Icons, null);

    public static string Serialize(Manifest manifest) => JsonSerializer.Serialize(manifest, Json);

    public sealed record Manifest(
        string Name, string ShortName, string Description, string Lang, string Id, string StartUrl, string Scope,
        string BackgroundColor, IReadOnlyList<Icon> Icons, IReadOnlyList<Shortcut>? Shortcuts)
    {
        public string Display => "standalone";
        public string Orientation => "any";
        public string ThemeColor => "#2563eb";
    }

    public sealed record Icon(string Src, string Sizes, string Type, string Purpose);

    public sealed record Shortcut(string Name, string Description, string Url, IReadOnlyList<Icon> Icons)
    {
        public string ShortName => Name;
    }
}
