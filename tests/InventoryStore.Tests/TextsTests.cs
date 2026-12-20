using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.Json;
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

    [Theory]
    [InlineData("en", "Dec 31, 2026")]
    [InlineData("de", "31. Dez. 2026")]
    public void DatesFollowTheLanguage(string culture, string expected) =>
        Assert.Equal(expected, In(culture, () => Texts.ShortDate(new DateOnly(2026, 12, 31))));

    // The rows of tests/fixtures/date-input.json, read by Node's test too; a row with an offset runs where the local zone has its zone's rules (Etc/UTC is UTC)
    private static bool InZone(string zone) => TimeZoneInfo.TryFindSystemTimeZoneById(zone, out var z) && z.HasSameRules(TimeZoneInfo.Local);
    public static IEnumerable<object?[]> DateRows() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "date-input.json"))).RootElement.GetProperty("rows").EnumerateArray()
            .Where(row => !row.TryGetProperty("zone", out var zone) || InZone(zone.GetString()!))
            .Select(row => new object?[] { row.GetProperty("text").GetString(), row.GetProperty("date").GetString() });

    [Theory]
    [MemberData(nameof(DateRows))]
    public void DateInput_MeansTheSameInEveryLanguage(string? text, string? date)
    {
        foreach (var culture in new[] { "en", "de", "en-GB" })
            Assert.Equal(date, In(culture, () => DateInput.Parse(text)?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));
    }
}
