using InventoryStore.Application.Interfaces.Services;

namespace InventoryStore.Tests.Fakes;

public class SelfHosted : IHostingMode
{
    public bool IsProfessionalServicesHosted => false;
}
