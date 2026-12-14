using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Application.Services;

/// <summary>
/// Connections to other servers that belong to no module. An admin can turn them off under Settings > General.
/// They are on until then.
/// </summary>
public class InternetSwitches(ISettingsService settings)
{
    public const string Maps = "privacy.maps";
    public const string Updates = "privacy.updates";
    public const string Tunnels = "privacy.tunnels";

    public async Task<bool> IsOnAsync(string key) => ModuleSwitch.IsOn(await settings.GetAsync(key), enabledByDefault: true);

    public Task SetAsync(string key, bool on) => settings.SetAsync(key, ModuleSwitch.ToStored(on, enabledByDefault: true));
}
