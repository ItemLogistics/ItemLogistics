namespace InventoryStore.Application.Services;

/// <summary>The time span of whole days in the configured time zone.</summary>
internal static class DayRange
{
    // The last day counts in full
    public static (DateTime Start, DateTime End) Utc(TimeZoneInfo zone, DateTime? fromDay, DateTime? toDay) => (
        fromDay is { } from ? StartOfDayUtc(zone, from) : DateTime.MinValue,
        toDay is { } to && to.Date < DateTime.MaxValue.Date ? StartOfDayUtc(zone, to.AddDays(1)).AddTicks(-1) : DateTime.MaxValue);

    private static DateTime StartOfDayUtc(TimeZoneInfo zone, DateTime day)
    {
        var start = DateTime.SpecifyKind(day.Date, DateTimeKind.Unspecified);
        // Some countries change the clocks at midnight, the day then starts later
        while (zone.IsInvalidTime(start)) start = start.AddMinutes(15);
        // Or have midnight twice, the day starts with the first one
        if (zone.IsAmbiguousTime(start)) return DateTime.SpecifyKind(start - zone.GetAmbiguousTimeOffsets(start).Max(), DateTimeKind.Utc);
        return TimeZoneInfo.ConvertTimeToUtc(start, zone);
    }
}
