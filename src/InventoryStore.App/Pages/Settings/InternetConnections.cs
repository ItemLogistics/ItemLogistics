using InventoryStore.App.Email;
using InventoryStore.App.Modules;
using InventoryStore.App.Services;
using InventoryStore.App.Utilities;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Pages.Settings;

/// <summary>What the card "Connections to the internet" shows.</summary>
public sealed record InternetConnections(
    bool Maps, bool Updates, bool UpdatesConfigured, bool Tunnels,
    bool Lookup, bool Pictures, bool SafetyData, bool Email, bool Webhooks,
    bool Ntfy, string NtfyServer, bool LetsEncrypt)
{
    public static async Task<InternetConnections> LoadAsync(
        InternetSwitches switches, IModuleRegistry modules, ISettingsService settings, UpdateCheckService updates)
    {
        var on = await modules.GetEnabledMapAsync();
        async Task<bool> HasAsync(string key) => !string.IsNullOrWhiteSpace(await settings.GetAsync(key));
        // A row is on while its module and one of its services are (lookup-sources.js, #65 7f); stored pictures load while lookup is on
        async Task<bool> AnyAsync(params string[] services) { foreach (var s in services) if (await switches.IsOnAsync("privacy.lookup." + s)) return true; return false; }

        return new InternetConnections(
            await switches.IsOnAsync(InternetSwitches.Maps),
            await switches.IsOnAsync(InternetSwitches.Updates),
            updates.IsConfigured,
            await switches.IsOnAsync(InternetSwitches.Tunnels),
            on["lookup"] && await AnyAsync("openlibrary", "upcitemdb", "openfoodfacts"), on["lookup"], on["sds"] && await AnyAsync("pubchem"),
            on["email"], on["webhooks"],
            await HasAsync("ntfy.topic"),
            await settings.GetAsync("ntfy.server") ?? "https://ntfy.sh",
            // Behind a reverse proxy the app leaves certificates to the proxy.
            !ProxyOptions.Current.Enabled && await settings.GetAsync("https.enabled") == "true" && await settings.GetAsync("https.mode") == "letsencrypt");
    }
}
