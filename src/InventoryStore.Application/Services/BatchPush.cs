using System.Text;
using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Services;

/// <summary>
/// The text of the one push message for a list booked at once. The same item for the same person is one line with the
/// pieces added up, and the text stays below ntfy's limit of 4096 bytes: longer text would arrive as a file to download.
/// In English, like the other push messages.
/// </summary>
public static class BatchPush
{
    public const int MaxBytes = 4000;    // a little room below 4096

    /// <summary>The title counts pieces, like the lines of the body.</summary>
    public static (string Title, string Tags) Title(IReadOnlyCollection<ItemPush> pushes)
    {
        var pieces = pushes.Sum(p => p.Quantity);
        var outs = pushes.Count(p => p.Kind == PushKind.CheckOut);
        return outs == pushes.Count ? ($"{pieces} Items Checked Out", "arrow_up")
            : outs == 0 ? ($"{pieces} Items Returned", "white_check_mark")
            : ($"{pieces} Items Checked Out or Returned", "arrows_counterclockwise");
    }

    public static string Body(IEnumerable<ItemPush> pushes, int maxBytes = MaxBytes)
    {
        var lines = pushes
            .GroupBy(p => (p.Kind, p.ItemName, p.Who))
            .Select(g => g.Key.Kind == PushKind.CheckOut
                ? $"{g.Key.Who} checked out {g.Sum(p => p.Quantity)}x {g.Key.ItemName}"
                : $"{g.Key.Who} returned {g.Sum(p => p.Quantity)}x {g.Key.ItemName}")
            .ToList();

        var body = new StringBuilder();
        for (var i = 0; i < lines.Count; i++)
        {
            var rest = lines.Count - i - 1;
            // The last line may use the room the note about the rest would need
            var room = maxBytes - Encoding.UTF8.GetByteCount(body.ToString()) - (rest > 0 ? Encoding.UTF8.GetByteCount(More(rest + 1)) + 1 : 0);
            var line = (i > 0 ? "\n" : "") + lines[i];
            if (Encoding.UTF8.GetByteCount(line) > room)
                return body.Append(i > 0 ? "\n" : "").Append(More(lines.Count - i)).ToString();
            body.Append(line);
        }
        return body.ToString();
    }

    private static string More(int count) => $"…and {count} more";
}
