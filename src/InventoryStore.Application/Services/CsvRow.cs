using System.Globalization;

namespace InventoryStore.Application.Services;

/// <summary>One line of an exported report.</summary>
internal static class CsvRow
{
    public static string Of(params string?[] cells) => string.Join(Separator, cells.Select(c => Escape(c ?? "")));

    // Excel splits a file only at the separator of its own language, which is a semicolon in German.
    private static string Separator => CultureInfo.CurrentCulture.TextInfo.ListSeparator == ";" ? ";" : ",";

    public static string Number(long value) => value.ToString(CultureInfo.InvariantCulture);

    public static string Time(DateTime? value) => value?.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) ?? "";

    // A leading =, +, - or @ makes a spreadsheet run the cell as a formula; these values are typed by users.
    private static string Escape(string cell)
    {
        if (cell.Length > 0 && "=+-@\t".Contains(cell[0]) && !long.TryParse(cell, out _)) cell = "'" + cell;
        return cell.IndexOfAny([',', ';', '"', '\n', '\r']) >= 0 ? $"\"{cell.Replace("\"", "\"\"")}\"" : cell;
    }
}
