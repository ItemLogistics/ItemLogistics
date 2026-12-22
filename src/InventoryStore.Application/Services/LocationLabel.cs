using System.Globalization;

namespace InventoryStore.Application.Services;

/// <summary>
/// The code on the label of a location, for example LOC00012. It is made from the id, so it stays valid after a rename.
/// It has no hyphen, because a scanner that is set to another keyboard types a different character for it. Node reads a
/// scanned label (server/src/stock/location-label.ts).
/// </summary>
public static class LocationLabel
{
    public static string Of(int id) => "LOC" + id.ToString("D5", CultureInfo.InvariantCulture);
}
