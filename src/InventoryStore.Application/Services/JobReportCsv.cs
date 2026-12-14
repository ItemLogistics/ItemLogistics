using System.Text;
using InventoryStore.Application.DTOs;
using static InventoryStore.Application.Services.CsvRow;

namespace InventoryStore.Application.Services;

public static class JobReportCsv
{
    public static string Write(IEnumerable<JobSummaryDto> jobs)
    {
        var csv = new StringBuilder();
        AppendRow("Job", "Item", "Type", "Quantity", "Who", "CheckedOut (UTC)", "Ended (UTC)", "MinutesOut", "Status", "Client");

        foreach (var job in jobs)
        {
            foreach (var used in job.Consumables)
                AppendRow(job.JobNumber, used.ItemName, "Consumable", Number(used.QuantityUsed), "", "", "", "", "", used.Client);

            foreach (var item in job.Reusables)
            foreach (var c in item.Checkouts)
                AppendRow(job.JobNumber, item.ItemName, "Reusable", Number(c.Quantity), c.Who, Time(c.CheckedOutAt),
                    Time(c.EndedAt), Number((long)c.Duration.TotalMinutes), c.Standing, c.Client);
        }

        return csv.ToString();

        void AppendRow(params string?[] cells) => csv.AppendLine(Of(cells));
    }
}
