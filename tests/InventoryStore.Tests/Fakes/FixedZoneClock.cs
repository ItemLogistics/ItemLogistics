using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

public class FixedZoneClock(string id) : IAppTimeZone
{
    public string Id => id;
    public TimeZoneInfo Zone { get; } = TimeZoneInfo.FindSystemTimeZoneById(id);
    public DateTime Now() => throw new NotSupportedException();
    public DateOnly Today() => throw new NotSupportedException();
    public void Set(string? newId) => throw new NotSupportedException();
}
