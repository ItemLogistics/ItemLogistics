using System.Text;
using InventoryStore.Application.DTOs;
using static InventoryStore.Application.Services.CsvRow;

namespace InventoryStore.Application.Services;

public static class CheckoutListCsv
{
    public static string Write(IEnumerable<CheckoutRow> rows)
    {
        var csv = new StringBuilder();
        csv.AppendLine(Of("Client", "Person", "Item", "SKU", "Quantity", "Status", "CheckedOut (UTC)", "Ended (UTC)", "Job", "Notes", "Kit"));

        foreach (var row in rows)
            csv.AppendLine(Of(row.ClientName, row.CheckedOutBy, row.ItemName, row.SKU, Number(row.Quantity), row.Standing,
                Time(row.CheckedOutAt), Time(row.EndedAt), row.JobNumber, row.Notes, row.KitName));

        return csv.ToString();
    }
}
