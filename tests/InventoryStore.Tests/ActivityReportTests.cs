using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class ActivityReportTests
{
    private static readonly DateTime Start = new(2026, 3, 2, 9, 0, 0, DateTimeKind.Utc);

    private readonly SilentActivityLogRepository _activity = new();

    // The printed Activity Log says "Latest 500 entries", so both cases below must hold.
    public ActivityReportTests()
    {
        for (var i = 0; i < ReportService.ActivityLimit + 20; i++)
            _activity.Logs.Add(new ActivityLog { Id = i, Timestamp = Start.AddMinutes(i) });
    }

    private ReportService Service(string zone = "UTC") =>
        new(null!, _activity, null!, null!, null!, null!, null!, new SelfHosted(), new FixedZoneClock(zone));

    [Fact]
    public async Task WithoutADateRange_OnlyTheNewestEntriesAreListed()
    {
        var logs = (await Service().GetActivityReportAsync()).ToList();

        Assert.Equal(500, logs.Count);
        Assert.Equal(_activity.Logs[^1].Timestamp, logs[0].Timestamp);
    }

    [Fact]
    public async Task WithADateRange_EveryEntryInItIsListed()
    {
        var logs = await Service().GetActivityReportAsync(Start, Start.AddDays(1));

        Assert.Equal(_activity.Logs.Count, logs.Count());
    }

    [Theory]
    // The clocks go forward on this day in Berlin: it has 23 hours
    [InlineData("Europe/Berlin", "2026-03-29", "2026-03-28T23:00Z", "2026-03-29T22:00Z")]
    [InlineData("America/New_York", "2026-05-04", "2026-05-04T04:00Z", "2026-05-05T04:00Z")]
    // The clocks go forward at midnight: the day starts at 1:00
    [InlineData("America/Santiago", "2026-09-06", "2026-09-06T04:00Z", "2026-09-07T03:00Z")]
    // The clocks go back at 1:00: midnight happens twice
    [InlineData("Atlantic/Azores", "2026-10-25", "2026-10-25T00:00Z", "2026-10-26T01:00Z")]
    public async Task ADateRange_IsTheWholeDayInTheConfiguredZone(string zone, string date, string start, string nextStart)
    {
        var first = DateTimeOffset.Parse(start).UtcDateTime;
        var next  = DateTimeOffset.Parse(nextStart).UtcDateTime;
        _activity.Logs.Clear();
        foreach (var time in new[] { first.AddSeconds(-1), first, next.AddSeconds(-1), next })
            _activity.Logs.Add(new ActivityLog { Timestamp = time });

        var logs = await Service(zone).GetActivityReportAsync(DateTime.Parse(date), DateTime.Parse(date));

        Assert.Equal([first, next.AddSeconds(-1)], logs.Select(l => l.Timestamp));
    }

    [Fact]
    public async Task ADateRange_WithoutAnEnd_IsOpen()
    {
        var logs = await Service().GetActivityReportAsync(DateTime.MinValue, DateTime.MaxValue);
        Assert.Equal(_activity.Logs.Count, logs.Count());
    }

    private class SelfHosted : IHostingMode
    {
        public bool IsProfessionalServicesHosted => false;
    }
}
