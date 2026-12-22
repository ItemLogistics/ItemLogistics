using System.Text;
using InventoryStore.Application.Services;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class InventoryImportTests
{
    private static InventoryService Service(FakeInventoryRepository inventory) => new(inventory, new SilentActivityLogRepository(),
        new FakeCategoryRepository(), null!, null!, new FakeKitRepository(), null!, new SilentWebhookService(), new FakeStockTransaction(), null!);

    [Fact]
    public async Task ARowWithAnUnreadableExpiryDateIsReported_AndTheRestStillImport()
    {
        var inventory = new FakeInventoryRepository();
        var service = Service(inventory);
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate\n"
                + "Consumable,Glue,1,0,,,,31.12.2026\nConsumable,Paint,1,0,,,,31/12/2026\nConsumable,Screws,1,0,,,,\n";

        // An exported file starts with the byte order mark
        byte[] file = [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(csv)];

        var (imported, failed, errors) = await service.ImportFromCsvAsync(new MemoryStream(file), 1, "alex");

        Assert.Equal((2, 1), (imported, failed));
        Assert.StartsWith("Row 3:", Assert.Single(errors));
        Assert.Equal([new DateOnly(2026, 12, 31), null], inventory.Items.Select(i => i.ExpiryDate));
    }

    // The export puts one apostrophe before a cell a spreadsheet would run as a formula (server/src/lib/csv.ts guarded, the same signs)
    [Fact]
    public async Task TheApostropheOfAnExportedCell_IsTakenOffAgain()
    {
        var inventory = new FakeInventoryRepository();
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description\n"
                + "Consumable,'-20 °C freezer,1,0,'@1,,,,\"'=1+1, \"\"x\"\"\"\nConsumable,'＝x,1,0,-5,,,,'t Hooft\nConsumable,''=x,1,0,'＠3,,,,'\nConsumable,'+5V supply,1,0,'＋1,,,,'－2\n";

        var (imported, _, _) = await Service(inventory).ImportFromCsvAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), 1, "alex");

        Assert.Equal(4, imported);
        Assert.Equal([("-20 °C freezer", "@1", "=1+1, \"x\""), ("＝x", "-5", "'t Hooft"), ("''=x", "＠3", "'"), ("+5V supply", "＋1", "－2")],
            inventory.Items.Select(i => (i.Name, i.SKU, i.Description)));
    }
}
