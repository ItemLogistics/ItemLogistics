using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

public class FixedZoneClock : IAppTimeZone
{
    public DateOnly Today() => new(2026, 1, 2);
}
