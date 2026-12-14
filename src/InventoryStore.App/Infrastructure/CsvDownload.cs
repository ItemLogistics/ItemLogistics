using System.Text;

namespace InventoryStore.App.Infrastructure;

/// <summary>A CSV file for the browser. Excel recognizes umlauts only with the byte order mark at the start.</summary>
internal static class CsvDownload
{
    public const string ContentType = "text/csv";

    public static byte[] Bytes(string csv) => [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(csv)];
}
