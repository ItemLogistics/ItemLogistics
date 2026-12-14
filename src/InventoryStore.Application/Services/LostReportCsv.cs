using System.Text;
using InventoryStore.Application.DTOs;
using static InventoryStore.Application.Services.CsvRow;

namespace InventoryStore.Application.Services;

/// <summary>The lost or the written-off pieces as shown in Reports > Lost Items.</summary>
public static class LostReportCsv
{
    public static string Write(IEnumerable<LostItemRow> rows)
    {
        var csv = new StringBuilder();
        csv.AppendLine(Of("Item", "SKU", "Location", "Quantity", "LastWith", "Client", "Job", "Lost (UTC)", "WrittenOff (UTC)", "WrittenOffBy", "Notes"));

        foreach (var row in rows)
            csv.AppendLine(Of(row.ItemName, row.SKU, row.ItemLocation, Number(row.Quantity), row.LastCheckedOutBy,
                row.ClientName, row.JobNumber, Time(row.LostAt), Time(row.WrittenOffAt), row.WrittenOffBy, row.Notes));

        return csv.ToString();
    }
}
