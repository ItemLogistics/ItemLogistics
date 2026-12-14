namespace InventoryStore.Application.DTOs;

public enum JobLines { All, Reusable, Out, Returned, Lost, WrittenOff, Used }

/// <summary>What the Jobs report shows. The texts are searched for anywhere, empty ones do not filter.</summary>
public record JobReportFilter(string? Client = null, string? JobNumber = null, string? Item = null, JobLines Show = JobLines.All)
{
    public bool IsEmpty => this is { Client: null, JobNumber: null, Item: null, Show: JobLines.All };
}
