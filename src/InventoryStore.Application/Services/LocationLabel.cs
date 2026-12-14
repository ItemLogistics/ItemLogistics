using System.Globalization;
using System.Text.RegularExpressions;

namespace InventoryStore.Application.Services;

/// <summary>
/// The code on the label of a location, for example LOC00012. It is made from the id, so it stays valid after a rename.
/// It has no hyphen, because a scanner that is set to another keyboard types a different character for it.
/// </summary>
public static partial class LocationLabel
{
    public static string Of(int id) => "LOC" + id.ToString("D5", CultureInfo.InvariantCulture);

    /// <summary>Null if the code is not a label. A number that cannot be an id gives 0, which no location has.</summary>
    public static int? IdOf(string code) =>
        Pattern().Match(code.Trim()) is { Success: true } match
            ? int.TryParse(match.Groups[1].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : 0
            : null;

    [GeneratedRegex("^LOC([0-9]{5,})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Pattern();
}
