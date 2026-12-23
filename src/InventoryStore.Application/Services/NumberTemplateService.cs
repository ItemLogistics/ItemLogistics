using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class NumberTemplateService : INumberTemplateService
{
    public const string ModuleKey = "numbers";
    private const string ModuleSetting = $"module.{ModuleKey}.enabled";

    private readonly INumberTemplateRepository _templates;
    private readonly ISettingsService _settings;
    private readonly IStockTransaction _transaction;

    public NumberTemplateService(INumberTemplateRepository templates, ISettingsService settings, IStockTransaction transaction)
    {
        _templates = templates;
        _settings = settings;
        _transaction = transaction;
    }

    public async Task<bool> IsOnAsync() => ModuleSwitch.IsOn(await _settings.GetAsync(ModuleSetting), enabledByDefault: false);

    public async Task<IReadOnlyList<NumberTemplateDto>> GetAllAsync(NumberKind? kind = null)
    {
        var templates = new List<NumberTemplateDto>();
        foreach (var t in (await _templates.GetAllAsync()).Where(t => kind is null || t.Kind == kind))
            templates.Add(new NumberTemplateDto(t.Id, t.Kind, t.Prefix, await NextFreeAsync(t)));
        return templates;
    }

    public Task<NumberTemplateDto> CreateAsync(NumberKind kind, string? next) => _transaction.RunAsync(async () =>
    {
        if (!Enum.IsDefined(kind)) throw new InvalidOperationException(T("Choose clients or items."));
        var template = new NumberTemplate { Kind = kind };
        await SetNextAsync(template, next);
        await _templates.CreateAsync(template);
        return new NumberTemplateDto(template.Id, template.Kind, template.Prefix, Format(template));
    });

    public Task UpdateAsync(int id, string? next) => _transaction.RunAsync(async () =>
    {
        var template = await GetAsync(id);
        await SetNextAsync(template, next);
        await _templates.UpdateAsync(template);
    });

    public Task DeleteAsync(int id) => _transaction.RunAsync(async () => await _templates.DeleteAsync(await GetAsync(id)));

    public Task SetCategoryTemplateAsync(int categoryId, int? templateId) => _transaction.RunAsync(async () =>
    {
        if (templateId is { } id && (await _templates.GetByIdAsync(id))?.Kind != NumberKind.Item)
            throw new InvalidOperationException(T("This number template no longer exists."));
        await _templates.SetCategoryTemplateAsync(categoryId, templateId);
    });

    // The prefix decides which template a scanned number belongs to, so two templates must not share it.
    private async Task SetNextAsync(NumberTemplate template, string? next)
    {
        var (prefix, number, digits) = NumberTemplateText.Parse(next);
        if ((await _templates.GetAllAsync()).FirstOrDefault(t =>
                t.Id != template.Id && string.Equals(t.Prefix, prefix, StringComparison.OrdinalIgnoreCase)) is { } other)
            throw new InvalidOperationException(T("The template {0} already gives numbers that start like this.", Format(other)));

        template.Prefix = prefix;
        template.NextNumber = number;
        template.Digits = digits;
    }

    private async Task<NumberTemplate> GetAsync(int id) =>
        await _templates.GetByIdAsync(id) ?? throw new InvalidOperationException(T("This number template no longer exists."));

    // The next number of the template that nobody has yet, ignoring the case. Node gives it (server/src/stock/numbers.ts).
    private async Task<string> NextFreeAsync(NumberTemplate template)
    {
        const int batch = 10;
        for (var start = template.NextNumber; ; start += batch)
        {
            var candidates = Enumerable.Range(0, batch).Select(i => NumberTemplateText.Format(template.Prefix, start + i, template.Digits)).ToList();
            var inUse = await _templates.NumbersInUseAsync(candidates);
            if (candidates.Find(c => !inUse.Contains(c)) is { } free) return free;
        }
    }

    private static string Format(NumberTemplate template) =>
        NumberTemplateText.Format(template.Prefix, template.NextNumber, template.Digits);
}
