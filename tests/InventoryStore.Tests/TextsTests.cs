using System.Globalization;
using System.Runtime.CompilerServices;
using InventoryStore.Application.Localization;

namespace InventoryStore.Tests;

public class TextsTests
{
    // Other tests compare English messages, whatever the language of the computer.
    [ModuleInitializer]
    internal static void UseEnglish() => CultureInfo.DefaultThreadCurrentUICulture = CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("en");

    private static TResult In<TResult>(string culture, Func<TResult> read)
    {
        var (before, beforeUi) = (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture);
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo(culture);
            return read();
        }
        finally { (CultureInfo.CurrentCulture, CultureInfo.CurrentUICulture) = (before, beforeUi); }
    }

    [Theory]
    [InlineData("en", "Password")]
    [InlineData("de", "Passwort")]
    [InlineData("de-AT", "Passwort")]
    [InlineData("fr", "Password")]
    public void TheLanguageDecides_AndEnglishIsTheFallback(string culture, string expected) =>
        Assert.Equal(expected, In(culture, () => T("Password")));

    [Fact]
    public void AMissingTranslation_ShowsTheEnglishText()
    {
        var text = "Not in any file: {0}";
        Assert.Equal("Not in any file: 3", In("de", () => T(text, 3)));
    }

    [Fact]
    public void TextWithoutValues_MayContainBraces()
    {
        var text = "Use {braces}";
        Assert.Equal(text, T(text));
    }

}
