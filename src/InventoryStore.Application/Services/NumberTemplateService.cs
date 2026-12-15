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
            templates.Add(new NumberTemplateDto(t.Id, t.Kind, t.Prefix, (await FreeNumbersAsync(t, 1, [])).Single().Number));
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

    public async Task<string?> TakeAsync(int? templateId, NumberKind kind) =>
        (await TakeManyAsync(templateId, kind, 1, [])).FirstOrDefault();

    public async Task<IReadOnlyList<string>> TakeManyAsync(int? templateId, NumberKind kind, int count, IReadOnlyCollection<string> alsoInUse)
    {
        if (templateId is not { } id || count <= 0 || !await IsOnAsync()) return [];

        return await _transaction.RunAsync(async () =>
        {
            var template = await _templates.GetByIdAsync(id);
            if (template is null || template.Kind != kind)
                throw new InvalidOperationException(T("This number template no longer exists. Choose another one or type a number."));

            var numbers = await FreeNumbersAsync(template, count, alsoInUse);
            template.NextNumber = numbers[^1].Value + 1;
            await _templates.UpdateAsync(template);
            return numbers.Select(n => n.Number).ToList();
        });
    }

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

    // The next numbers of the template that nobody has yet, ignoring the case. Asks only about the numbers it would give.
    private async Task<List<(string Number, long Value)>> FreeNumbersAsync(NumberTemplate template, int count, IReadOnlyCollection<string> alsoInUse)
    {
        var notSavedYet = alsoInUse is HashSet<string> set && set.Comparer == StringComparer.OrdinalIgnoreCase
            ? set : new HashSet<string>(alsoInUse, StringComparer.OrdinalIgnoreCase);
        var free = new List<(string Number, long Value)>(count);
        for (var start = template.NextNumber; free.Count < count; )
        {
            // A few more than needed, because typed numbers can be among them
            var batch = Math.Clamp(count - free.Count + 10, 10, 500);
            var candidates = Enumerable.Range(0, batch)
                .Select(i => (Number: NumberTemplateText.Format(template.Prefix, start + i, template.Digits), Value: start + i))
                .Where(c => !notSavedYet.Contains(c.Number))
                .ToList();
            var inUse = await _templates.NumbersInUseAsync(candidates.Select(c => c.Number).ToList());
            free.AddRange(candidates.Where(c => !inUse.Contains(c.Number)).Take(count - free.Count));
            start += batch;
        }
        return free;
    }

    private static string Format(NumberTemplate template) =>
        NumberTemplateText.Format(template.Prefix, template.NextNumber, template.Digits);
}
