using System.Text;
using InventoryStore.Application.Services;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class InventoryImportTests
{
    [Fact]
    public async Task ARowWithAnUnreadableExpiryDateIsReported_AndTheRestStillImport()
    {
        var inventory = new FakeInventoryRepository();
        var service = new InventoryService(inventory, new SilentActivityLogRepository(), new FakeCategoryRepository(), null!, null!,
            new FakeKitRepository(), null!, null!, new SilentWebhookService(), new FakeStockTransaction(), null!);
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate\n"
                + "Consumable,Glue,1,0,,,,31.12.2026\nConsumable,Paint,1,0,,,,31/12/2026\nConsumable,Screws,1,0,,,,\n";

        // An exported file starts with the byte order mark
        byte[] file = [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(csv)];

        var (imported, failed, errors) = await service.ImportFromCsvAsync(new MemoryStream(file), 1, "alex");

        Assert.Equal((2, 1), (imported, failed));
        Assert.StartsWith("Row 3:", Assert.Single(errors));
        Assert.Equal([new DateOnly(2026, 12, 31), null], inventory.Items.Select(i => i.ExpiryDate));
    }
}
