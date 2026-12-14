namespace InventoryStore.Application.DTOs;

public record JobSummaryDto(
    string JobNumber,
    DateTime LastActivityAt,
    IReadOnlyList<JobConsumableDto> Consumables,
    IReadOnlyList<JobReusableDto> Reusables)
{
    public int WrittenOffUnits => Reusables.Sum(r => r.UnitsWrittenOff);
    public int LostUnits => Reusables.Sum(r => r.UnitsLost);
}
