using System.Text;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InventoryStore.Tests;

// Number templates on a real database, because saving at the same time and rolling back cannot be shown with lists.
public class NumberTemplateTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        await SwitchModule(true);
    }

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    private Task SwitchModule(bool on) => _db.Use<ISettingsService>(s => s.SetAsync("module.numbers.enabled", on ? "true" : null));

    private Task<NumberTemplateDto> Template(NumberKind kind, string next) =>
        _db.Use<INumberTemplateService, NumberTemplateDto>(n => n.CreateAsync(kind, next));

    private Task<IReadOnlyList<NumberTemplateDto>> Templates() =>
        _db.Use<INumberTemplateService, IReadOnlyList<NumberTemplateDto>>(n => n.GetAllAsync());

    private async Task<string?> Client(int? template, string? typed = null, string name = "Sam") =>
        (await _db.Use<IClientService, ClientDto>(c =>
            c.CreateAsync(new CreateClientDto(name, null, null, null, null, null, null, typed, template)))).Number;

    private async Task<string?> Item(int? template, string? typed = null, ItemType type = ItemType.Consumable, int? category = null) =>
        (await _db.Use<IInventoryService, InventoryItemDto>(i => i.CreateItemAsync(
            new CreateInventoryItemDto("Water", 1, null, "Shelf", typed, 0, type, null, category, null, NumberTemplateId: template), 1, "alex"))).SKU;

    [Theory]
    [InlineData("X-1", "X-", 1, 1)]
    [InlineData(" ABC-12 ", "ABC-", 12, 2)]
    [InlineData("K-0099", "K-", 99, 4)]
    [InlineData("H20", "H", 20, 2)]
    [InlineData("2024-001", "2024-", 1, 3)]
    public void TheDigitsAtTheEnd_AreTheNumber(string text, string prefix, long number, int digits) =>
        Assert.Equal((prefix, number, digits), NumberTemplateText.Parse(text));

    [Theory]
    [InlineData("")]
    [InlineData("ABC-")]
    [InlineData("X-1234567890123456")]
    public void ATemplateWithoutANumberAtTheEnd_IsRefused(string text) =>
        Assert.Throws<InvalidOperationException>(() => NumberTemplateText.Parse(text));

    [Fact]
    public async Task NewClients_GetOneNumberAfterTheOther()
    {
        var x = await Template(NumberKind.Client, "X-1");

        Assert.Equal(["X-1", "X-2"], [await Client(x.Id), await Client(x.Id)]);
        Assert.Equal("X-3", Assert.Single(await Templates()).Next);
    }

    [Fact]
    public async Task LeadingZeros_Stay()
    {
        var k = await Template(NumberKind.Client, "K-0099");

        Assert.Equal(["K-0099", "K-0100"], [await Client(k.Id), await Client(k.Id)]);
        Assert.Equal("K-10000", NumberTemplateText.Format("K-", 10000, 4));
    }

    [Fact]
    public async Task TwoTemplates_CountEachOnItsOwn()
    {
        var x = await Template(NumberKind.Client, "X-1");
        var abc = await Template(NumberKind.Client, "ABC-12");

        Assert.Equal(["X-1", "ABC-12", "X-2", "ABC-13"], [await Client(x.Id), await Client(abc.Id), await Client(x.Id), await Client(abc.Id)]);
    }

    [Fact]
    public async Task ATypedNumber_ComesFirstAndIsSkippedLater_IgnoringCase()
    {
        var x = await Template(NumberKind.Client, "X-1");
        await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "X-3" });

        Assert.Equal("x-2", await Client(x.Id, typed: "x-2"));
        Assert.Equal("X-1", (await Templates())[0].Next);
        Assert.Equal(["X-1", "X-4"], [await Client(x.Id), await Client(x.Id)]);
    }

    [Fact]
    public async Task TheSamePrefix_IsRefusedForClientsAndItems()
    {
        await Template(NumberKind.Client, "K-1");
        var item = await Template(NumberKind.Item, "H20-1");

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => Template(NumberKind.Item, "k-50"));
        Assert.Contains("K-1", refused.Message);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            _db.Use<INumberTemplateService>(n => n.UpdateAsync(item.Id, "K-7")));
        await _db.Use<INumberTemplateService>(n => n.UpdateAsync(item.Id, "H20-50"));
        Assert.Equal("H20-50", (await Templates()).Single(t => t.Id == item.Id).Next);
    }

    [Fact]
    public async Task DeletingATemplate_KeepsTheNumbersAndTheCategoryLosesOnlyItsTemplate()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");
        var drinkable = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Drinkable", null)));
        await _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(drinkable.Id, h20.Id));
        Assert.Equal(h20.Id, (await Category(drinkable.Id)).NumberTemplateId);
        Assert.Equal("H20-1", await Item(h20.Id, category: drinkable.Id));

        await _db.Use<INumberTemplateService>(n => n.DeleteAsync(h20.Id));

        Assert.Empty(await Templates());
        Assert.Equal("Drinkable", (await Category(drinkable.Id)).Name);
        Assert.Null((await Category(drinkable.Id)).NumberTemplateId);
        Assert.Equal(1, await _db.Read(db => db.InventoryItems.CountAsync(i => i.SKU == "H20-1")));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Item(h20.Id));
    }

    private Task<CategoryDto> Category(int id) => _db.Use<ICategoryService, CategoryDto>(async c => (await c.GetByIdAsync(id))!);

    [Fact]
    public async Task ACategory_TakesOnlyAnItemTemplate()
    {
        var clients = await Template(NumberKind.Client, "K-1");
        var tools = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Tools", null)));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(tools.Id, clients.Id)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Item(clients.Id));
    }

    [Fact]
    public async Task AFailedSave_DoesNotMoveTheCounter()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");

        _db.Failure.On = true;
        await Assert.ThrowsAsync<IOException>(() => Item(h20.Id));
        _db.Failure.On = false;

        Assert.Equal(0, await _db.Read(db => db.InventoryItems.CountAsync()));
        Assert.Equal("H20-1", await Item(h20.Id));
    }

    [Fact]
    public async Task SavingAtTheSameTime_GivesDifferentNumbers()
    {
        var x = await Template(NumberKind.Client, "X-1");
        var h20 = await Template(NumberKind.Item, "H20-1");

        var numbers = await Task.WhenAll(Enumerable.Range(0, 40).Select(i => Task.Run(() =>
            i % 2 == 0 ? Client(x.Id, name: $"Client {i}") : Item(h20.Id))));

        Assert.Equal(40, numbers.Distinct().Count());
        Assert.Equal(Enumerable.Range(1, 20).Select(i => $"X-{i}").Order(), numbers.Where(n => n!.StartsWith('X')).Order());
        Assert.Equal(["X-21", "H20-21"], (await Templates()).Select(t => t.Next));
    }

    [Theory]
    [InlineData(ItemType.Consumable)]
    [InlineData(ItemType.Reusable)]
    [InlineData(ItemType.Kit)]
    public async Task EveryKindOfItem_GetsTheNumber_AndAnExistingSkuIsNeverReplaced(ItemType type)
    {
        var h20 = await Template(NumberKind.Item, "H20-1");

        Assert.Equal("H20-1", await Item(h20.Id, type: type));
        Assert.Equal("4006381333931", await Item(h20.Id, typed: "4006381333931", type: type));
        var withoutSku = await _db.AddAsync(new ReusableItem { Name = "Juice" });
        var withSku = await _db.AddAsync(new ReusableItem { Name = "Tea", SKU = "T-1" });

        await Update(withoutSku, null, h20.Id);
        await Update(withSku, "T-1", h20.Id);

        Assert.Equal("H20-2", (await _db.ItemAsync<ReusableItem>(withoutSku)).SKU);
        Assert.Equal("T-1", (await _db.ItemAsync<ReusableItem>(withSku)).SKU);
        Assert.Equal("H20-3", (await Templates())[0].Next);
    }

    private Task Update(int id, string? sku, int? template) => _db.Use<IInventoryService>(i => i.UpdateItemAsync(id,
        new UpdateInventoryItemDto("Item", 0, null, null, sku, 0, null, null, null, NumberTemplateId: template), 1, "alex"));

    [Fact]
    public async Task WithTheModuleOff_NoNumberIsGiven_AndTheGivenOnesStay()
    {
        var x = await Template(NumberKind.Client, "X-1");
        Assert.Equal("X-1", await Client(x.Id));

        await SwitchModule(false);

        Assert.Null(await Client(x.Id, name: "Other"));
        Assert.Equal(1, await _db.Read(db => db.Clients.CountAsync(c => c.Number == "X-1")));
        Assert.Null((await _db.Use<IClientService, ClientDto>(c => c.QuickCreateAsync("Quick"))).Number);
    }

    [Fact]
    public async Task QuickCreate_UsesTheTemplateOnlyIfThereIsExactlyOne()
    {
        var quick = (string name) => _db.Use<IClientService, ClientDto>(c => c.QuickCreateAsync(name));
        Assert.Null((await quick("Nobody")).Number);
        await Template(NumberKind.Item, "H20-1");
        var x = await Template(NumberKind.Client, "X-1");

        Assert.Equal("X-1", (await quick("Anna")).Number);
        Assert.Equal("X-1", (await quick("anna")).Number);
        await Template(NumberKind.Client, "Y-1");
        Assert.Null((await quick("Ben")).Number);
        Assert.Equal("X-2", (await Templates()).Single(t => t.Id == x.Id).Next);
    }

    [Fact]
    public async Task TheClientImport_GivesNumbersOnlyWhenAsked_AndKeepsTypedOnes()
    {
        var x = await Template(NumberKind.Client, "X-1");
        var import = (string csv, int? template) => _db.Use<IClientImportService, ClientImportResultDto>(i => i.ImportAsync(new StringReader(csv), template));

        await import("Name,Number\nAnna,\n", null);
        var result = await import("Name,Number\nBen,\nCarla,X-1\nDora,\n", x.Id);

        Assert.Equal(3, result.Imported);
        var clients = await _db.Read(db => db.Clients.OrderBy(c => c.Id).ToListAsync());
        Assert.Equal(["Anna ", "Ben X-2", "Carla X-1", "Dora X-3"], clients.Select(c => $"{c.FirstName} {c.Number}"));
    }

    [Fact]
    public async Task TheItemImport_UsesTheTemplateOfTheCategory()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");
        var drinkable = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Drinkable", null)));
        await _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(drinkable.Id, h20.Id));
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category\n" +
                  "Consumable,Water,1,0,,,Drinkable\nConsumable,Juice,1,0,J-9,,Drinkable\nReusable,Drill,1,0,,,Tools\n";
        var import = (bool give) => _db.Use<IInventoryService, (int, int, IReadOnlyList<string>)>(i =>
            i.ImportFromCsvAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), 1, "alex", give));

        await import(false);
        await import(true);

        var items = await _db.Read(db => db.InventoryItems.OrderBy(i => i.Id).ToListAsync());
        Assert.Equal(["Water ", "Juice J-9", "Drill ", "Water H20-1", "Juice J-9", "Drill "], items.Select(i => $"{i.Name} {i.SKU}"));
    }

    [Fact]
    public async Task TheItemImport_NeverGivesASkuThatALaterRowNames_InAnyCategory()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");
        var drinkable = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Drinkable", null)));
        await _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(drinkable.Id, h20.Id));
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category\n" +
                  "Consumable,Water,1,0,,,Drinkable\nConsumable,Juice,1,0,H20-1,,Drinkable\nReusable,Kettle,1,0,h20-2,,Tools\n";

        await _db.Use<IInventoryService, (int, int, IReadOnlyList<string>)>(i =>
            i.ImportFromCsvAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), 1, "alex", true));

        var items = await _db.Read(db => db.InventoryItems.OrderBy(i => i.Id).ToListAsync());
        Assert.Equal(["Water H20-3", "Juice H20-1", "Kettle h20-2"], items.Select(i => $"{i.Name} {i.SKU}"));
        Assert.Equal("H20-4", (await Templates())[0].Next);
    }

    [Fact]
    public async Task AGoneTemplate_GivesTheMessageInTheImportAndWhenSaving()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");
        var x = await Template(NumberKind.Client, "X-1");
        var drinkable = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Drinkable", null)));
        await _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(drinkable.Id, h20.Id));
        var csv = "Type,Name,Quantity,MinimumQuantity,SKU,Location,Category\nConsumable,Water,1,0,,,Drinkable\n";
        // The import read the category before the template was deleted
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlRawAsync("DELETE FROM NumberTemplates WHERE Kind = 1"));

        var (imported, failed, errors) = await _db.Use<IInventoryService, (int, int, IReadOnlyList<string>)>(i =>
            i.ImportFromCsvAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), 1, "alex", true));

        Assert.Equal((0, 1), (imported, failed));
        Assert.Contains("This number template no longer exists.", Assert.Single(errors));
        foreach (var save in new Func<Task>[] { () => Item(h20.Id), () => Client(h20.Id), () => Item(x.Id), () => Item(99999),
                     () => _db.Use<IClientImportService, ClientImportResultDto>(i => i.ImportAsync(new StringReader("Name\nAnna\n"), h20.Id)) })
            Assert.StartsWith("This number template no longer exists.", (await Assert.ThrowsAsync<InvalidOperationException>(save)).Message);
        Assert.Equal(0, await _db.Read(db => db.Clients.CountAsync()) + await _db.Read(db => db.InventoryItems.CountAsync()));
    }

    [Fact]
    public async Task ATemplate_KeepsASkuGivenWhileTheFormWasOpen_AndWithoutOneAnEmptyFieldStillRemovesIt()
    {
        var h20 = await Template(NumberKind.Item, "H20-1");
        var juice = await _db.AddAsync(new ReusableItem { Name = "Juice", SKU = "4006381333931" });
        var tea = await _db.AddAsync(new ReusableItem { Name = "Tea", SKU = "T-1" });

        var given = await _db.Use<IInventoryService, string?>(i => i.UpdateItemAsync(juice,
            new UpdateInventoryItemDto("Juice", 0, null, null, null, 0, null, null, null, NumberTemplateId: h20.Id), 1, "alex"));
        await Update(tea, null, null);

        Assert.Null(given);
        Assert.Equal("4006381333931", (await _db.ItemAsync<ReusableItem>(juice)).SKU);
        Assert.Null((await _db.ItemAsync<ReusableItem>(tea)).SKU);
        Assert.Equal("H20-1", (await Templates())[0].Next);
    }

    [Fact]
    public async Task OtherLettersThanAToZ_AreAlsoSkippedIgnoringTheCase()
    {
        var u = await Template(NumberKind.Client, "Ü-1");
        await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "ü-1" });

        Assert.Equal("Ü-2", await Client(u.Id));
    }

    [Fact]
    public async Task ARestoredBackup_GoesOnFromTheNumbersGivenSince()
    {
        await _db.Use<AppDbContext>(async db => { db.Users.Add(new User { Username = "alex", PasswordHash = "x" }); await db.SaveChangesAsync(); });
        var x = await Template(NumberKind.Client, "X-1");
        var z = await Template(NumberKind.Item, "Z-0001");
        var onlyInBackup = await Template(NumberKind.Item, "B-7");
        var file = Path.Combine(Path.GetTempPath(), $"numbers-{Guid.NewGuid():N}.db");
        try
        {
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(file));
            Assert.Equal(["X-1", "X-2"], [await Client(x.Id, name: "A"), await Client(x.Id, name: "B")]);
            // Made again under another id, and with lower case letters
            await _db.Use<INumberTemplateService>(n => n.DeleteAsync(z.Id));
            await Template(NumberKind.Item, "z-0040");
            await _db.Use<INumberTemplateService>(n => n.DeleteAsync(onlyInBackup.Id));

            await _db.Use<DatabaseBackup>(b => b.RestoreAsync(file));

            Assert.Equal(["X-3", "Z-0040", "B-7"], (await Templates()).OrderBy(t => t.Id).Select(t => t.Next));
            Assert.Equal("X-3", await Client(x.Id, name: "C"));
        }
        finally
        {
            File.Delete(file);
        }
    }

    [Fact]
    public async Task AnOlderDatabase_GetsTheTableAndTheColumn()
    {
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlRawAsync(
            "DROP TABLE NumberTemplates; ALTER TABLE Categories DROP COLUMN NumberTemplateId;"));
        SqliteConnection.ClearAllPools();
        await Assert.ThrowsAnyAsync<SqliteException>(Templates);

        await _db.InitializeAsync();

        var h20 = await Template(NumberKind.Item, "H20-1");
        var tools = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Tools", null)));
        await _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(tools.Id, h20.Id));
        Assert.Equal(h20.Id, (await Category(tools.Id)).NumberTemplateId);
    }

    [Fact]
    public async Task AnOlderBackup_GetsTheTableWhenItIsRestored()
    {
        await _db.Use<AppDbContext>(async db => { db.Users.Add(new User { Username = "alex", PasswordHash = "x" }); await db.SaveChangesAsync(); });
        await Template(NumberKind.Client, "X-1");
        var file = Path.Combine(Path.GetTempPath(), $"older-{Guid.NewGuid():N}.db");
        try
        {
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(file));
            using (var older = new SqliteConnection($"Data Source={file};Pooling=False"))
            {
                older.Open();
                using var command = older.CreateCommand();
                command.CommandText = "DROP TABLE NumberTemplates; ALTER TABLE Categories DROP COLUMN NumberTemplateId;";
                command.ExecuteNonQuery();
            }

            await _db.Use<DatabaseBackup>(b => b.RestoreAsync(file));

            Assert.Empty(await Templates());
            var x = await Template(NumberKind.Client, "X-1");
            Assert.Equal("X-1", await Client(x.Id));
        }
        finally
        {
            File.Delete(file);
        }
    }
}
