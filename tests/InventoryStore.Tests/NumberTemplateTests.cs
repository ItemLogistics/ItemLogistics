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

    // What an item gets on another page: Node takes the numbers (server/src/stock/numbers.ts), here they are just there
    private Task Given(string number) => _db.AddAsync(new ReusableItem { Name = "Water", SKU = number });

    private async Task<string> Next() => (await Templates())[0].Next;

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
    public async Task TheNextNumber_IsTheFirstNobodyHas_WithItsZeros_IgnoringCase()
    {
        await Template(NumberKind.Item, "K-0099");
        Assert.Equal("K-0099", await Next());

        foreach (var number in (string[])["k-0099", "K-0100", "K-0102"]) await Given(number);
        await _db.Use<AppDbContext>(async db => { db.Clients.Add(new Client { FirstName = "Sam", Number = "K-0101" }); await db.SaveChangesAsync(); });
        Assert.Equal("K-0103", await Next());

        for (var i = 103; i < 125; i++) await Given($"K-0{i}");
        Assert.Equal("K-0125", await Next());
        Assert.Equal("K-10000", NumberTemplateText.Format("K-", 10000, 4));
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
        await Given("H20-1");

        await _db.Use<INumberTemplateService>(n => n.DeleteAsync(h20.Id));

        Assert.Empty(await Templates());
        Assert.Equal("Drinkable", (await Category(drinkable.Id)).Name);
        Assert.Null((await Category(drinkable.Id)).NumberTemplateId);
        Assert.Equal(1, await _db.Read(db => db.InventoryItems.CountAsync(i => i.SKU == "H20-1")));
    }

    private Task<CategoryDto> Category(int id) => _db.Use<ICategoryService, CategoryDto>(async c => (await c.GetByIdAsync(id))!);

    [Fact]
    public async Task ACategory_TakesOnlyAnItemTemplate()
    {
        var clients = await Template(NumberKind.Client, "K-1");
        var tools = await _db.Use<ICategoryService, CategoryDto>(c => c.CreateAsync(new CreateCategoryDto("Tools", null)));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            _db.Use<INumberTemplateService>(n => n.SetCategoryTemplateAsync(tools.Id, clients.Id)));
    }

    [Fact]
    public async Task OtherLettersThanAToZ_AreAlsoSkippedIgnoringTheCase()
    {
        await Template(NumberKind.Item, "Ü-1");
        await _db.AddAsync(new ReusableItem { Name = "Drill", SKU = "ü-1" });
        await _db.Use<AppDbContext>(async db => { db.Clients.Add(new Client { FirstName = "Sam", Number = "ü-2" }); await db.SaveChangesAsync(); });

        Assert.Equal("Ü-3", await Next());
    }

    [Fact]
    public async Task ARestoredBackup_GoesOnFromTheNumbersGivenSince()
    {
        await _db.Use<AppDbContext>(async db => { db.Users.Add(new User { Username = "alex", PasswordHash = "x" }); await db.SaveChangesAsync(); });
        var x = await Template(NumberKind.Item, "X-1");
        var z = await Template(NumberKind.Item, "Z-0001");
        var onlyInBackup = await Template(NumberKind.Item, "B-7");
        var file = Path.Combine(Path.GetTempPath(), $"numbers-{Guid.NewGuid():N}.db");
        try
        {
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(file));
            await _db.Use<INumberTemplateService>(n => n.UpdateAsync(x.Id, "X-3"));
            // Made again under another id, and with lower case letters
            await _db.Use<INumberTemplateService>(n => n.DeleteAsync(z.Id));
            await Template(NumberKind.Item, "z-0040");
            await _db.Use<INumberTemplateService>(n => n.DeleteAsync(onlyInBackup.Id));

            await _db.Use<DatabaseBackup>(b => b.RestoreAsync(file));

            Assert.Equal(["X-3", "Z-0040", "B-7"], (await Templates()).OrderBy(t => t.Id).Select(t => t.Next));
        }
        finally
        {
            File.Delete(file);
        }
    }
}
