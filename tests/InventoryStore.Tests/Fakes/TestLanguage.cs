using System.Globalization;
using System.Runtime.CompilerServices;

namespace InventoryStore.Tests.Fakes;

// Exports and dates follow the language, so the tests must not depend on the one of the computer.
internal static class TestLanguage
{
    [ModuleInitializer]
    internal static void Set() =>
        CultureInfo.DefaultThreadCurrentCulture = CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("en");
}
